"use strict";
(()=>{
 const $=id=>document.getElementById(id),pattern=/^routine-status-[a-f0-9]{32}$/;let channel='',latest=null,polling=false,timer;
 const day=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const dateKey=()=>{const p=new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()),v={};p.forEach(x=>v[x.type]=x.value);return v.year+'-'+v.month+'-'+v.day;};
 function node(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;}
 function time(v){if(!/^\d{2}:\d{2}$/.test(v))return '';const [h,m]=v.split(':').map(Number);return (h<12?'오전 ':'오후 ')+(h%12||12)+':'+String(m).padStart(2,'0');}
 function actual(v){return v&&!isNaN(Date.parse(v))?new Date(v).toLocaleTimeString('ko-KR',{timeZone:'Asia/Seoul',hour:'numeric',minute:'2-digit'}):'';}
 function valid(v){return v&&v.version===1&&/^\d{4}-\d{2}-\d{2}$/.test(v.date)&&!isNaN(Date.parse(v.updatedAt))&&v.children?.length===2&&v.children.every(c=>typeof c.name==='string'&&c.name.length<30&&Array.isArray(c.tasks)&&c.tasks.length<=300&&c.tasks.every(t=>Array.isArray(t)&&t.length===6&&t.every(x=>typeof x==='string'&&x.length<=200)&&['done','start','both','travel'].includes(t[3])));}
 async function decode(message){if(typeof message!=='string'||!message.startsWith('RS1:')||message.length>5000)return null;const bytes=Uint8Array.from(atob(message.slice(4)),c=>c.charCodeAt(0));const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));const text=await new Response(stream).text();if(text.length>100000)return null;const v=JSON.parse(text);return valid(v)?v:null;}
 function isComplete(task){return Boolean(task[3]==='start'?task[4]:task[5]);}
 function isWake(task){return task[0]==='기상'&&task[1]==='07:00'&&task[2]==='08:00'&&task[3]==='done';}
 function render(){
  $('cards').replaceChildren();if(!latest)return;
  if(latest.date!==dateKey()){$('updated').textContent='';$('notice').textContent='오늘 상태가 아직 도착하지 않았어요. 패드에서 앱을 열고 인터넷 연결을 확인해 주세요. 마지막 수신: '+latest.date;return;}
  const wakeWinner=latest.children.find(child=>child.tasks.some(task=>isWake(task)&&task[5]));
  const hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Seoul',hour:'2-digit',hourCycle:'h23'}).format(new Date()));
  latest.children.forEach((child,i)=>{
   const finished=child.tasks.filter(isComplete).length;
   const card=node('article','card'+(i?' jia':''));
   const head=node('div','card-head'), name=node('div','card-name');
   name.append(node('h2','',child.name),node('span','',finished+' / '+child.tasks.length+' 완료'));
   const bar=node('div','progress'), fill=node('div');
   fill.style.width=(child.tasks.length?finished/child.tasks.length*100:0)+'%';
   bar.append(fill);head.append(name,bar);card.append(head);
   const list=node('ul','task-list');
   for(const task of child.tasks){
    const [title,scheduled,end,mode,started,finishedAt]=task;
    const done=isComplete(task), active=Boolean(started)&&!done;
    const travel=mode==='travel', wake=isWake(task);
    const locked=wake&&(hour!==7||Boolean(wakeWinner));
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
   }
   if(!child.tasks.length)list.append(node('li','empty','오늘 등록된 할 일이 없어요.'));
   card.append(list);$('cards').append(card);
  });
  const ago=Math.max(0,Math.floor((Date.now()-Date.parse(latest.updatedAt))/60000));$('updated').textContent='패드 갱신 '+actual(latest.updatedAt)+(ago?' · '+ago+'분 전':' · 방금');$('notice').textContent=ago>=20?'최근 20분 동안 갱신되지 않았어요. 마지막 수신 상태이며, 패드 연결이 끊겼을 수 있습니다.':'읽기 전용 화면입니다. 변경 사항은 패드에서만 입력할 수 있어요.';
 }
 async function poll(){if(!channel||polling)return;polling=true;const requestedChannel=channel;try{const response=await fetch('https://ntfy.sh/'+channel+'/json?poll=1&since=all',{cache:'no-store',signal:AbortSignal.timeout(15000)});if(channel!==requestedChannel)return;if(!response.ok)throw Error('HTTP '+response.status);const lines=(await response.text()).trim().split('\n').filter(Boolean);for(const line of lines){try{const m=JSON.parse(line);if(m.event!=='message')continue;const v=await decode(m.message);if(channel!==requestedChannel)return;if(v&&(!latest||Date.parse(v.updatedAt)>Date.parse(latest.updatedAt))){latest=v;sessionStorage.setItem('routine-mom-snapshot',JSON.stringify({channel,data:v}));}}catch(_){}}$('connection').textContent='● 조회 연결됨';if(!latest)$('notice').textContent='패드의 첫 상태 전송을 기다리고 있어요. 최신 앱을 패드에서 열어 주세요.';render();}catch(_){$('connection').textContent='연결 재시도 중';$('notice').textContent='새 상태를 받지 못했어요. 표시된 내용은 마지막 수신 상태입니다.';}finally{polling=false;clearTimeout(timer);timer=setTimeout(poll,15000);}}
 function connect(value){try{const raw=value.trim(),v=raw.includes('#')?new URL(raw).hash.slice(1):raw;if(!pattern.test(v))throw Error();channel=v;latest=null;location.hash=v;$('connect').hidden=true;try{const saved=JSON.parse(sessionStorage.getItem('routine-mom-snapshot'));if(saved?.channel===channel&&valid(saved.data))latest=saved.data;}catch(_){}render();poll();}catch(_){$('connection').textContent='패드 설정에 표시된 조회 주소를 확인해 주세요.';}}
 async function sendReaction(button){if(!channel)return;const reaction=button.dataset.reaction;if(!reaction)return;button.disabled=true;const label=button.textContent;try{const response=await fetch('https://ntfy.sh/',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({topic:channel,title:'엄마 메시지',message:'RM1:'+reaction,priority:3,tags:['speech_balloon']})});if(!response.ok)throw Error();button.textContent='보냈어요';setTimeout(()=>button.textContent=label,1500);}catch(_){button.textContent='다시 눌러요';setTimeout(()=>button.textContent=label,1500);}finally{setTimeout(()=>button.disabled=false,300);}}
 $('chat-form').onsubmit=async e=>{e.preventDefault();const input=$('chat-text'),button=$('chat-send'),text=input.value.replace(/\s+/g,' ').trim();if(!channel||!text||button.disabled)return;button.disabled=true;try{const response=await fetch('https://ntfy.sh/',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({topic:channel,title:'엄마 메시지',message:'RC1:'+text.slice(0,200),priority:3,tags:['speech_balloon']})});if(!response.ok)throw Error();input.value='';button.textContent='보냈어요';}catch(_){button.textContent='다시 눌러요';}finally{setTimeout(()=>{button.textContent='전송';button.disabled=false;},1500);}};
 document.querySelectorAll('[data-reaction]').forEach(button=>button.addEventListener('click',()=>sendReaction(button)));
 $('connect-form').onsubmit=e=>{e.preventDefault();connect($('channel').value);};$('disconnect').onclick=()=>{clearTimeout(timer);channel='';latest=null;sessionStorage.removeItem('routine-mom-snapshot');history.replaceState(null,'',location.pathname);$('connect').hidden=false;$('cards').replaceChildren();$('updated').textContent='';$('connection').textContent='연결 대기';};window.addEventListener('online',poll);document.addEventListener('visibilitychange',()=>{if(!document.hidden)poll();});setInterval(render,60000);render();if(pattern.test(location.hash.slice(1)))connect(location.hash.slice(1));
})();
