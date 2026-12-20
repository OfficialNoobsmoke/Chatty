const $ = selector => document.querySelector(selector);
function makeUserId(){
  if(globalThis.crypto?.randomUUID)return globalThis.crypto.randomUUID();
  if(globalThis.crypto?.getRandomValues){const bytes=new Uint8Array(16);globalThis.crypto.getRandomValues(bytes);bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;return [...bytes].map((value,index)=>`${index===4||index===6||index===8||index===10?'-':''}${value.toString(16).padStart(2,'0')}`).join('')}
  return `user-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}
const userId = localStorage.getItem('chatty-user-id') || sessionStorage.getItem('chatty-user-id') || makeUserId();
localStorage.setItem('chatty-user-id', userId);
sessionStorage.setItem('chatty-user-id', userId);
let name = localStorage.getItem('chatty-name') || sessionStorage.getItem('chatty-name') || '';
let socket, retryTimer, reconnectDelay = 700, activeKind = 'room', activeTarget = 'lobby', activeKey = 'room:lobby', toastTimer;
const online = new Map();
const contacts = new Map();
const unread = new Set();

function esc(value){return String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function timeLabel(value){return new Date(value).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})}
function send(value){if(socket?.readyState===WebSocket.OPEN)socket.send(JSON.stringify(value));else showToast('Reconnecting… your message was not sent.')}
function avatarClass(id){const colors=['avatar-lavender','avatar-peach','avatar-sky','avatar-rose','avatar-sage'];let n=0;for(const c of id)n=(n+c.charCodeAt(0))%colors.length;return colors[n]}
function makeMessage(message){
  const own=message.senderId===userId;
  const article=document.createElement('article');article.className=`message ${own?'self':avatarClass(message.senderId)}`;
  article.innerHTML=`<span class="message-avatar">${esc((message.author||'?')[0].toUpperCase())}</span><div class="message-body"><div class="message-header"><strong>${esc(message.author)}</strong><time>${esc(timeLabel(message.createdAt))}</time></div><p>${esc(message.text)}</p></div>`;
  return article;
}
function renderMessages(items){
  const list=$('#message-list');list.replaceChildren(...items.map(makeMessage));
  const empty=items.length===0;$('#welcome').classList.toggle('hidden',!empty);$('#channel-intro').classList.toggle('hidden',activeKind!=='room'||activeTarget!=='lobby'||empty);
  $('#conversation').scrollTop=$('#conversation').scrollHeight;
}
function showToast(message){const toast=$('#toast');toast.textContent=message;toast.classList.remove('hidden');clearTimeout(toastTimer);toastTimer=setTimeout(()=>toast.classList.add('hidden'),2500)}
function setConnection(connected){$('#connection-state').classList.toggle('is-online',connected);$('#connection-label').textContent=connected?'Connected':'Connecting';$('#welcome-online').textContent=`${online.size} other ${online.size===1?'person':'people'} online`}
function updateUnread(){
  const count=unread.size,badge=$('#notification-count'),button=$('#notifications-button'),lobby=$('.room-unread');
  badge.textContent=String(count);badge.classList.toggle('hidden',count===0);button.classList.toggle('has-unread',count>0);
  const label=count?`${count} unread ${count===1?'conversation':'conversations'}`:'No unread messages';button.title=label;button.setAttribute('aria-label',label);
  lobby?.classList.toggle('hidden',!unread.has('room:lobby'));
}
function activeConversationName(){return activeKind==='room'?'lobby':(online.get(activeTarget)?.name||contacts.get(activeTarget)?.name||'Private chat')}
function openRoom(){activeKind='room';activeTarget='lobby';activeKey='room:lobby';unread.delete(activeKey);updateUnread();renderPeople();renderMessages([]);$('#crumb-title').textContent='lobby';$('#message-input').placeholder='Message #lobby…';document.querySelector('.room')?.classList.add('active');document.querySelectorAll('.person').forEach(button=>button.classList.remove('active'));$('#channel-intro').classList.remove('hidden');send({type:'open',kind:'room'});$('#sidebar').classList.remove('open')}
function openDm(id){if(!id||id===userId)return;activeKind='dm';activeTarget=id;activeKey=`dm:${[userId,id].sort().join(':')}`;unread.delete(activeKey);updateUnread();const target=online.get(id)||contacts.get(id);const targetName=target?.name||'Private chat';$('#crumb-title').textContent=targetName;$('#message-input').placeholder=`Message ${targetName} privately…`;$('#channel-intro').classList.add('hidden');document.querySelector('.room')?.classList.remove('active');document.querySelectorAll('.person').forEach(button=>button.classList.toggle('active',button.dataset.userId===id));renderPeople();renderMessages([]);send({type:'open',kind:'dm',targetId:id});$('#sidebar').classList.remove('open')}
function personButton(user, isOnline){
  const button=document.createElement('button');button.className=`person${activeKind==='dm'&&activeTarget===user.id?' active':''}`;button.dataset.userId=user.id;button.title=`Start a private conversation with ${user.name}`;
  button.innerHTML=`<span class="avatar ${avatarClass(user.id)}">${esc((user.name||'?')[0].toUpperCase())}${isOnline?'<span class="online-dot"></span>':''}</span><span class="person-meta"><strong>${esc(user.name)}</strong><small>${isOnline?'Online':'Offline'}</small></span>${unread.has(`dm:${[userId,user.id].sort().join(':')}`)?'<span class="dm-unread" aria-label="Unread messages"></span>':''}`;
  button.addEventListener('click',()=>openDm(user.id));return button;
}
function renderPeople(){
  const people=$('#people-list'),saved=$('#contacts-list');people.replaceChildren();saved.replaceChildren();
  for(const user of online.values())people.append(personButton(user,true));
  if(online.size===0){const empty=document.createElement('div');empty.className='people-empty';empty.textContent='No one else is online yet';people.append(empty)}
  for(const contact of contacts.values())if(!online.has(contact.id))saved.append(personButton(contact,false));
  $('#online-count').textContent=`${online.size} other ${online.size===1?'person':'people'}`;$('#welcome-online').textContent=`${online.size} other ${online.size===1?'person':'people'} online`;
  if(activeKind==='dm'){$('#crumb-title').textContent=activeConversationName();$('#message-input').placeholder=`Message ${activeConversationName()} privately…`}
  updateUnread();
}
function showNameModal(message=''){$('#name-error').textContent=message;$('#name-input').value=name;$('#name-modal').classList.remove('hidden');$('#name-input').focus()}
function connect(){
  setConnection(false);const protocol=location.protocol==='https:'?'wss:':'ws:';socket=new WebSocket(`${protocol}//${location.host}/ws`);
  socket.addEventListener('open',()=>{reconnectDelay=700;if(name)send({type:'hello',id:userId,name});else showNameModal()});
  socket.addEventListener('message',event=>{
    let data;try{data=JSON.parse(event.data)}catch{return}
    if(data.type==='ready'){name=localStorage.getItem('chatty-name')||sessionStorage.getItem('chatty-name')||name;$('#name-modal').classList.add('hidden');$('#profile-name').textContent=name;$('#profile-avatar').textContent=(name[0]||'?').toUpperCase();$('#mini-avatar').textContent=(name[0]||'?').toUpperCase();$('.profile-meta small').innerHTML='<span class="status-indicator"></span>Online';setConnection(true);send({type:'open',kind:activeKind,targetId:activeTarget});return}
    if(data.type==='name-taken'){name='';localStorage.removeItem('chatty-name');sessionStorage.removeItem('chatty-name');showNameModal(data.message);return}
    if(data.type==='server-error'){showToast(data.message);return}
    if(data.type==='error'){showNameModal(data.message);return}
    if(data.type==='presence'){
      online.clear();for(const user of data.online||[])online.set(user.id,user);
      contacts.clear();for(const contact of data.contacts||[])contacts.set(contact.id,contact);
      renderPeople();return;
    }
    if(data.type==='history'){if(data.key===activeKey)renderMessages(data.messages||[]);return}
    if(data.type==='message'){
      if(data.key===activeKey){
        if(!$('#message-list').querySelector(`[data-message-id="${CSS.escape(data.message.id)}"]`)){
          const element=makeMessage(data.message);element.dataset.messageId=data.message.id;$('#message-list').append(element);$('#welcome').classList.add('hidden');$('#channel-intro').classList.add('hidden');$('#conversation').scrollTop=$('#conversation').scrollHeight;
        }
      }else if(data.message.senderId!==userId){unread.add(data.key);updateUnread();renderPeople()}
    }
  });
  socket.addEventListener('close',()=>{setConnection(false);clearTimeout(retryTimer);retryTimer=setTimeout(connect,reconnectDelay);reconnectDelay=Math.min(reconnectDelay*1.7,8000)});
  socket.addEventListener('error',()=>socket.close());
}

document.querySelector('.room').addEventListener('click',openRoom);
$('#composer').addEventListener('submit',event=>{
  event.preventDefault();const input=$('#message-input');const text=input.value.trim();if(!text)return;
  send({type:'send',kind:activeKind,targetId:activeKind==='dm'?activeTarget:undefined,text});input.value='';input.style.height='auto';input.focus();
});
$('#message-input').addEventListener('input',event=>{const textarea=event.target;textarea.style.height='auto';textarea.style.height=Math.min(textarea.scrollHeight,120)+'px'});
$('#message-input').addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();$('#composer').requestSubmit()}});
$('#emoji-button').addEventListener('click',()=>{const input=$('#message-input');input.setRangeText(' 😊',input.selectionStart,input.selectionEnd,'end');input.focus()});
$('#attach-button').addEventListener('click',()=>showToast('Attachments are not available yet.'));
$('#mobile-menu').addEventListener('click',()=>$('#sidebar').classList.toggle('open'));
$('#search-launch').addEventListener('click',()=>{const query=prompt('Search this conversation:');if(!query)return;const matches=[...$('#message-list').querySelectorAll('.message')].filter(el=>el.textContent.toLowerCase().includes(query.toLowerCase()));if(matches.length){matches[0].scrollIntoView({behavior:'smooth',block:'center'});showToast(`${matches.length} ${matches.length===1?'message':'messages'} found`)}else showToast('No messages found in this conversation')});
$('#notifications-button').addEventListener('click',()=>{const next=unread.values().next().value;if(!next){showToast('You’re all caught up.');return}if(next==='room:lobby')openRoom();else{const other=next.slice(3).split(':').find(id=>id!==userId);openDm(other)}});
$('#profile').addEventListener('click',()=>showNameModal());
$('#name-form').addEventListener('submit',event=>{
  event.preventDefault();const next=$('#name-input').value.trim().replace(/\s+/g,' ').slice(0,32);if(!next){$('#name-error').textContent='Please enter a name.';return}
  name=next;localStorage.setItem('chatty-name',name);sessionStorage.setItem('chatty-name',name);$('#profile-name').textContent=name;$('#profile-avatar').textContent=name[0].toUpperCase();$('#mini-avatar').textContent=name[0].toUpperCase();send({type:'hello',id:userId,name});
});
document.addEventListener('keydown',event=>{if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='k'){event.preventDefault();$('#search-launch').click()}if(event.key==='Escape')$('#sidebar').classList.remove('open')});
connect();
