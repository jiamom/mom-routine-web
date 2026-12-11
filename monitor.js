"use strict";
(()=>{
 const $=id=>document.getElementById(id),pattern=/^routine-status-[a-f0-9]{32}$/;let channel='',latest=null,polling=false,timer;
 // Family mode: the page reads the family's own encrypted data instead of waiting for the tablet to send it.
 const firebase={apiKey:'AIzaSyCKGU1oFoP_ZN8dEgZT42-_78hCOLMzLuM',projectId:'today-dd41b'};
 const familyKey='routine-mom-family',authKey='routine-mom-auth',chatKey='routine-mom-chat';
 let family=null,chat={cleared:0,list:[]};
 const day=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const dateKey=()=>{const p=new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()),v={};p.forEach(x=>v[x.type]=x.value);return v.year+'-'+v.month+'-'+v.day;};
 function node(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;}
 function time(v){if(!/^\d{2}:\d{2}$/.test(v))return '';const [h,m]=v.split(':').map(Number);return (h<12?'오전 ':'오후 ')+(h%12||12)+':'+String(m).padStart(2,'0');}
 function actual(v){return v&&!isNaN(Date.parse(v))?new Date(v).toLocaleTimeString('ko-KR',{timeZone:'Asia/Seoul',hour:'numeric',minute:'2-digit'}):'';}
 function valid(v){return v&&v.version===1&&/^\d{4}-\d{2}-\d{2}$/.test(v.date)&&!isNaN(Date.parse(v.updatedAt))&&v.children?.length>=1&&v.children.length<=8&&v.children.every(c=>typeof c.name==='string'&&c.name.length<30&&Array.isArray(c.tasks)&&c.tasks.length<=300&&c.tasks.every(t=>Array.isArray(t)&&t.length===6&&t.every(x=>typeof x==='string'&&x.length<=200)&&['done','start','both','travel'].includes(t[3])));}
 async function decode(message){if(typeof message!=='string'||!message.startsWith('RS1:')||message.length>5000)return null;const bytes=Uint8Array.from(atob(message.slice(4)),c=>c.charCodeAt(0));const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));const text=await new Response(stream).text();if(text.length>100000)return null;const v=JSON.parse(text);return valid(v)?v:null;}
 function isComplete(task){return Boolean(task[3]==='start'?task[4]:task[5]);}
 function isWake(task){return task[0]==='기상'&&task[1]==='07:00'&&task[2]==='08:00'&&task[3]==='done';}

 // ---- family mode: sign in, read, decrypt ----
 const hex=buffer=>Array.from(new Uint8Array(buffer),b=>b.toString(16).padStart(2,'0')).join('');
 const toBase64=bytes=>{let text='';for(let i=0;i<bytes.length;i+=8192)text+=String.fromCharCode.apply(null,bytes.subarray(i,i+8192));return btoa(text);};
 const fromBase64=text=>Uint8Array.from(atob(text),c=>c.charCodeAt(0));
 const utf8=text=>new TextEncoder().encode(text);
 async function derive(code){
  const base=await crypto.subtle.importKey('raw',utf8(code),'PBKDF2',false,['deriveBits','deriveKey']);
  const options=salt=>({name:'PBKDF2',hash:'SHA-256',iterations:100000,salt:utf8(salt)});
  const familyId=hex(await crypto.subtle.deriveBits(options('routine-family-id-v1'),base,128));
  const key=await crypto.subtle.deriveKey(options('routine-family-key-v1'),base,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  return {code,familyId,key};
 }
 async function seal(text){const iv=crypto.getRandomValues(new Uint8Array(12)),sealed=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},family.key,utf8(text))),all=new Uint8Array(12+sealed.length);all.set(iv);all.set(sealed,12);return toBase64(all);}
 async function unseal(text){const all=fromBase64(text);return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:all.subarray(0,12)},family.key,all.subarray(12)));}
 function readAuth(){try{return JSON.parse(localStorage.getItem(authKey))||{};}catch(_){return {};}}
 async function signIn(url,body,form){const response=await fetch(url,{method:'POST',headers:{'Content-Type':form?'application/x-www-form-urlencoded':'application/json'},body:form?body:JSON.stringify(body)});if(!response.ok)throw Error('login');return response.json();}
 async function token(){
  const auth=readAuth(),key=encodeURIComponent(firebase.apiKey);
  if(auth.idToken&&auth.expires>Date.now()+60000)return auth.idToken;
  let idToken,refreshToken,seconds;
  if(auth.refreshToken){const data=await signIn('https://securetoken.googleapis.com/v1/token?key='+key,'grant_type=refresh_token&refresh_token='+encodeURIComponent(auth.refreshToken),true);idToken=data.id_token;refreshToken=data.refresh_token;seconds=data.expires_in;}
  else{const data=await signIn('https://identitytoolkit.googleapis.com/v1/accounts:signUp?key='+key,{returnSecureToken:true});idToken=data.idToken;refreshToken=data.refreshToken;seconds=data.expiresIn;}
  if(!idToken)throw Error('login');
  localStorage.setItem(authKey,JSON.stringify({idToken,refreshToken,expires:Date.now()+Number(seconds||3600)*1000}));
  return idToken;
 }
 const documents=()=>'projects/'+firebase.projectId+'/databases/(default)/documents';
 const root=()=>documents()+'/families/'+family.familyId+'/data';
 async function api(method,path,body){const response=await fetch('https://firestore.googleapis.com/v1/'+path,{method,cache:'no-store',headers:{'Authorization':'Bearer '+await token(),'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});if(!response.ok)throw Error('HTTP '+response.status);return response.json();}
 async function getDocs(names){
  const rows=await api('POST',documents()+':batchGet',{documents:names.map(name=>root()+'/'+name)}),result={};
  for(const row of rows||[]){const fields=row.found&&row.found.fields;if(!fields||!fields.data||!fields.at)continue;result[row.found.name.split('/').pop()]={text:await unseal(fields.data.stringValue),at:Number(fields.at.integerValue)};}
  return result;
 }
 async function putDoc(name,text){await api('PATCH',root()+'/'+name,{fields:{data:{stringValue:await seal(text)},at:{integerValue:String(Date.now())}}});}
 function wakeTimes(text){
  let saved={};try{saved=JSON.parse(text)||{};}catch(_){}
  const minutes=v=>{const m=/^(\d{2}):(\d{2})$/.exec(v||'');return m&&Number(m[1])<24&&Number(m[2])<60?Number(m[1])*60+Number(m[2]):NaN;};
  return minutes(saved.end)>minutes(saved.start)?{start:saved.start,end:saved.end}:{start:'07:00',end:'08:00'};
 }
 function buildSnapshot(docs,date){
  const children=JSON.parse(docs.children.text),weekly=docs.weekly?JSON.parse(docs.weekly.text):[],logs=docs['day-'+date]?JSON.parse(docs['day-'+date].text):{};
  const wake=wakeTimes(docs.wake&&docs.wake.text),weekday=(new Date(date+'T00:00:00Z').getUTCDay()+6)%7,kids=[];
  children.forEach((child,index)=>{
   if(!child||child.removed)return;
   const planned=((weekly[index]||[])[weekday]||[]).filter(task=>!task.date||task.date===date);
   const tasks=[{id:'daily-wake-up',name:'기상',time:wake.start,endTime:wake.end,mode:'done'}].concat(planned);
   kids.push({name:String(child.name),tasks:tasks.map(task=>{const entry=(logs[index]||{})[task.id]||{};return [String(task.name),task.time||'',task.endTime||'',['done','start','both','travel'].includes(task.mode)?task.mode:'done',entry.start||'',entry.done||''];})});
  });
  const changed=Math.max(...Object.keys(docs).filter(name=>name!=='chat').map(name=>docs[name].at));
  return {version:1,family:true,date,updatedAt:new Date(changed).toISOString(),children:kids};
 }
 // ---- family mode: chat kept in the family's data, merged with whatever the other devices wrote ----
 function mergeChat(server,mine){
  const cleared=Math.max(Number(server.cleared)||0,Number(mine.cleared)||0),byId=new Map();
  for(const item of [].concat(server.list||[],mine.list||[])){if(item&&typeof item.id==='string'&&typeof item.text==='string'&&Date.parse(item.at)>cleared)byId.set(item.id,item);}
  return {cleared,list:Array.from(byId.values()).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at)).slice(-200)};
 }
 function parseChat(text){try{const value=JSON.parse(text);return value&&Array.isArray(value.list)?value:{cleared:0,list:[]};}catch(_){return {cleared:0,list:[]};}}
 const chatShape=value=>JSON.stringify({cleared:value.cleared,ids:value.list.map(item=>item.id)});
 async function syncChat(found){
  const server=found?parseChat(found.text):{cleared:0,list:[]},merged=mergeChat(server,chat);
  chat=merged;localStorage.setItem(chatKey,JSON.stringify({family:family.familyId,chat}));
  if(chatShape(merged)!==chatShape(mergeChat(server,{cleared:0,list:[]})))await putDoc('chat',JSON.stringify(merged));
  renderChat();
 }
 function renderChat(){
  const log=$('chat-log');log.hidden=!family;log.replaceChildren();if(!family)return;
  for(const item of chat.list.slice(-30)){const row=node('li',item.mom?'mine':'kid');row.append(node('span','chat-meta',(item.from||'')+' · '+actual(item.at)),item.text);log.append(row);}
  if(!chat.list.length)log.append(node('li','chat-empty','아직 주고받은 메시지가 없어요.'));
  log.scrollTop=log.scrollHeight;
 }
 async function sendFamily(text){
  const id=crypto.randomUUID?crypto.randomUUID():hex(crypto.getRandomValues(new Uint8Array(16)));
  chat.list.push({id,from:'엄마',text,at:new Date().toISOString(),mom:true});
  renderChat();
  await syncChat((await getDocs(['chat'])).chat);
 }

 function render(){
  $('cards').replaceChildren();if(!latest)return;
  if(latest.date!==dateKey()){$('updated').textContent='';$('notice').textContent='오늘 상태가 아직 도착하지 않았어요. 패드에서 앱을 열고 인터넷 연결을 확인해 주세요. 마지막 수신: '+latest.date;return;}
  const wakeWinner=latest.family?null:latest.children.find(child=>child.tasks.some(task=>isWake(task)&&task[5]));
  const hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Seoul',hour:'2-digit',hourCycle:'h23'}).format(new Date()));
  latest.children.forEach((child,i)=>{
   const finished=child.tasks.filter(isComplete).length;
   const card=node('article','card'+(i%2?' jia':''));
   const head=node('div','card-head'), name=node('div','card-name');
   name.append(node('h2','',child.name),node('span','',finished+' / '+child.tasks.length+' 완료'));
   const bar=node('div','progress'), fill=node('div');
   fill.style.width=(child.tasks.length?finished/child.tasks.length*100:0)+'%';
   bar.append(fill);head.append(name,bar);card.append(head);
   const list=node('ul','task-list');
   child.tasks.forEach((task,position)=>{
    const [title,scheduled,end,mode,started,finishedAt]=task;
    const done=isComplete(task), active=Boolean(started)&&!done;
    const travel=mode==='travel', wake=latest.family?position===0:isWake(task);
    const locked=wake&&(latest.family?!done:hour!==7||Boolean(wakeWinner));
    const label=wake
     ? done?'기상 완료':wakeWinner?wakeWinner.name+' 먼저 체크':'기상'
     : done?mode==='start'?'시작됨':travel?'도착':'완료'
     : active?travel?'도착':'완료'
     : mode==='done'?'예정':travel?'출발':'시작';
    const row=node('li','task '+(done?'task-done':active?'task-active':'task-planned'));
    const info=node('div','task-info');
    const updatedAt=done?(mode==='start'?started:finishedAt):active?started:'';
    const shownTime=updatedAt?actual(updatedAt):time(scheduled)+(end?' ~ '+time(end):'');
    info.append(node('h3','',title),node('div','time',shownTime));
    const badge=node('span','badge'+(locked?' locked':''),label);
    row.append(info,badge);list.append(row);
   });
   if(!child.tasks.length)list.append(node('li','empty','오늘 등록된 할 일이 없어요.'));
   card.append(list);$('cards').append(card);
  });
  const ago=Math.max(0,Math.floor((Date.now()-Date.parse(latest.updatedAt))/60000));
  $('updated').textContent=(latest.family?'마지막 변경 ':'패드 갱신 ')+actual(latest.updatedAt)+(ago?' · '+ago+'분 전':' · 방금');
  $('notice').textContent=latest.family?'아이들이 체크하면 잠시 뒤 여기에 보여요. 화면을 열어 두면 10초마다 새로 불러와요.':'패드에서 체크할 때마다 상태가 와요. 새로고침을 누르면 최신 상태를 불러와요.';
 }
 async function pollFamily(){
  const current=family,date=dateKey();
  try{
   const docs=await getDocs(['children','weekly','wake','day-'+date,'chat']);
   if(family!==current)return;
   if(!docs.children){disconnect();$('connection').textContent='이 코드로 저장된 가족이 없어요. 패드 설정의 가족 코드를 확인해 주세요.';return;}
   latest=buildSnapshot(docs,date);$('connection').textContent='● 가족 연결됨';render();
   await syncChat(docs.chat);
  }catch(error){
   if(family!==current)return;
   $('connection').textContent='연결 재시도 중';$('notice').textContent='새 상태를 받지 못했어요. 표시된 내용은 마지막으로 받은 상태입니다.';
  }
 }
 async function poll(){if(polling)return;if(family){polling=true;try{await pollFamily();}finally{polling=false;}return;}if(!channel)return;polling=true;const requestedChannel=channel;try{const response=await fetch('https://ntfy.sh/'+channel+'/json?poll=1&since=all',{cache:'no-store',signal:AbortSignal.timeout(15000)});if(channel!==requestedChannel)return;if(!response.ok)throw Error('HTTP '+response.status);const lines=(await response.text()).trim().split('\n').filter(Boolean);for(const line of lines){try{const m=JSON.parse(line);if(m.event!=='message')continue;const v=await decode(m.message);if(channel!==requestedChannel)return;if(v&&(!latest||Date.parse(v.updatedAt)>Date.parse(latest.updatedAt))){latest=v;sessionStorage.setItem('routine-mom-snapshot',JSON.stringify({channel,data:v}));}}catch(_){}}$('connection').textContent='● 조회 연결됨';if(!latest)$('notice').textContent='패드의 첫 상태 전송을 기다리고 있어요. 최신 앱을 패드에서 열어 주세요.';render();}catch(_){$('connection').textContent='연결 재시도 중';$('notice').textContent='새 상태를 받지 못했어요. 표시된 내용은 마지막 수신 상태입니다.';}finally{polling=false;}}
 function familyCode(raw){const text=raw.replace(/^family-/i,'').toUpperCase().replace(/[^A-Z0-9]/g,'');return text.length===12?text:'';}
 async function connectFamily(code){
  $('connection').textContent='가족 내용을 불러오는 중…';
  try{
   family=await derive(code);channel='';latest=null;
   localStorage.setItem(familyKey,code);
   // The code opens everything the family stored, so it does not stay in the address bar.
   history.replaceState(null,'',location.pathname);
   try{const saved=JSON.parse(localStorage.getItem(chatKey));chat=saved&&saved.family===family.familyId?saved.chat:{cleared:0,list:[]};}catch(_){chat={cleared:0,list:[]};}
   $('connect').hidden=true;renderChat();poll();
  }catch(_){family=null;$('connection').textContent='이 브라우저에서는 가족 연결을 쓸 수 없어요.';}
 }
 function connect(value){try{const raw=value.trim(),v=raw.includes('#')?raw.slice(raw.indexOf('#')+1):raw;if(pattern.test(v)){family=null;renderChat();channel=v;latest=null;location.hash=v;$('connect').hidden=true;try{const saved=JSON.parse(sessionStorage.getItem('routine-mom-snapshot'));if(saved?.channel===channel&&valid(saved.data))latest=saved.data;}catch(_){}render();poll();return;}const code=familyCode(v);if(!code)throw Error();connectFamily(code);}catch(_){$('connection').textContent='패드 설정에 표시된 조회 주소나 가족 코드를 확인해 주세요.';}}
 function disconnect(){clearTimeout(timer);channel='';family=null;latest=null;chat={cleared:0,list:[]};sessionStorage.removeItem('routine-mom-snapshot');localStorage.removeItem(familyKey);localStorage.removeItem(chatKey);history.replaceState(null,'',location.pathname);$('connect').hidden=false;$('cards').replaceChildren();renderChat();$('updated').textContent='';$('connection').textContent='연결 대기';}
 async function sendReaction(button){if(!channel&&!family)return;const reaction=button.dataset.reaction;if(!reaction)return;button.disabled=true;const label=button.textContent;try{if(family)await sendFamily(reaction==='밥 먹어'?'밥 먹어라':reaction);else{const response=await fetch('https://ntfy.sh/',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({topic:channel,title:'엄마 메시지',message:'RM1:'+reaction,priority:3,tags:['speech_balloon']})});if(!response.ok)throw Error();}button.textContent='보냈어요';setTimeout(()=>button.textContent=label,1500);}catch(_){button.textContent='다시 눌러요';setTimeout(()=>button.textContent=label,1500);}finally{setTimeout(()=>button.disabled=false,300);}}
 $('chat-form').onsubmit=async e=>{e.preventDefault();const input=$('chat-text'),button=$('chat-send'),text=input.value.replace(/\s+/g,' ').trim();if((!channel&&!family)||!text||button.disabled)return;button.disabled=true;try{if(family)await sendFamily(text.slice(0,200));else{const response=await fetch('https://ntfy.sh/',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({topic:channel,title:'엄마 메시지',message:'RC1:'+text.slice(0,200),priority:3,tags:['speech_balloon']})});if(!response.ok)throw Error();}input.value='';button.textContent='보냈어요';}catch(_){button.textContent='다시 눌러요';}finally{setTimeout(()=>{button.textContent='전송';button.disabled=false;},1500);}};
 document.querySelectorAll('[data-reaction]').forEach(button=>button.addEventListener('click',()=>sendReaction(button)));
 $('connect-form').onsubmit=e=>{e.preventDefault();connect($('channel').value);};$('disconnect').onclick=disconnect;$('refresh').onclick=async()=>{const button=$('refresh');button.disabled=true;try{await poll();}finally{button.disabled=false;}};setInterval(render,60000);
 // Reading the family's data costs nothing per message, so an open page keeps itself fresh.
 setInterval(()=>{if(family&&!document.hidden)poll();},10000);
 document.addEventListener('visibilitychange',()=>{if(family&&!document.hidden)poll();});
 render();renderChat();
 const start=location.hash.slice(1);
 if(pattern.test(start)||familyCode(start)&&/^family-/i.test(start))connect(start);
 else{const stored=familyCode(localStorage.getItem(familyKey)||'');if(stored)connectFamily(stored);}
})();
