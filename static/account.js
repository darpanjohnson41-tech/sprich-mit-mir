
'use strict';
var accountUser=null,accountStorageKey=null,cloudRevision=0,cloudReady=false,cloudWriting=false,cloudDirty=false,cloudTimer=null;
async function accountRequest(path,method='GET',body){
  const controller=new AbortController(),clock=setTimeout(()=>controller.abort(),25000);
  try{
    const r=await fetch('/api/account'+path,{method,headers:{'Content-Type':'application/json','X-Sprich-Request':'1'},
      body:body===undefined?undefined:JSON.stringify(body),signal:controller.signal});
    const d=await r.json();if(!r.ok){const e=Error(d.error||'Account request failed.');e.status=r.status;throw e;}return d;
  }finally{clearTimeout(clock);}
}
function scheduleCloudSave(){
  if(!accountUser||!cloudReady)return;
  cloudDirty=true;
  try{localStorage.setItem(accountStorageKey+':pending','1');}catch(e){}
  $('saveState').textContent='Saved on device · syncing…';
  clearTimeout(cloudTimer);cloudTimer=setTimeout(flushCloud,500);
}
async function flushCloud(){
  if(!accountUser||!cloudReady||cloudWriting||!cloudDirty)return;
  cloudWriting=true;cloudDirty=false;let succeeded=false;
  const data={version:1,activeChatId,chats:JSON.parse(JSON.stringify(savedChats))};
  try{
    const d=await accountRequest('/history','PUT',{revision:cloudRevision,data});
    cloudRevision=d.revision;succeeded=true;
    if(!cloudDirty){localStorage.removeItem(accountStorageKey+':pending');$('saveState').textContent='Saved to your account';}
  }catch(e){
    cloudDirty=true;$('saveState').textContent='Saved on device · sync needs attention';
    $('accountStatus').textContent=e.message;
    if(e.status===409||e.status===401)cloudReady=false;
    $('syncAccount').hidden=false;
  }finally{cloudWriting=false;if(succeeded&&cloudDirty&&cloudReady){clearTimeout(cloudTimer);cloudTimer=setTimeout(flushCloud,500);}}
}
function mergeRecovered(remote,local){
  const merged=remote.slice();
  for(const c of local){
    const found=merged.find(x=>x.id===c.id);
    if(!found)merged.push(c);
    else if(JSON.stringify(found.messages)!==JSON.stringify(c.messages)){
      merged.push({...c,id:newChatId(),title:c.title+' (recovered device copy)'});
    }
  }
  return merged.sort((a,b)=>(b.updated||0)-(a.updated||0)).slice(0,20);
}
async function loadAccount(user,includeGuest=false){
  const guest=includeGuest?savedChats.slice():[];
  cloudReady=false;
  const d=await accountRequest('/history');
  if(conversation||busy||rec){accountUser=user;$('syncAccount').hidden=false;$('accountPanel').hidden=false;throw Error('Finish your current turn, then select Sync to restore your account history.');}
  accountUser=user;accountStorageKey=STORAGE_KEY+'.'+user.id;cloudRevision=d.revision;
  let cached=null,pending=false;
  try{cached=JSON.parse(localStorage.getItem(accountStorageKey)||'null');pending=localStorage.getItem(accountStorageKey+':pending')==='1';}catch(e){}
  const remote=d.data?.chats||[];
  const recovered=pending&&Array.isArray(cached?.chats)?cached.chats:[];
  savedChats=mergeRecovered(remote,[...guest,...recovered]);
  activeChatId=(pending?cached?.activeChatId:null)||d.data?.activeChatId||savedChats[0]?.id||null;
  cloudReady=true;cloudDirty=false;
  $('accountToggle').textContent='My account';$('signedInEmail').textContent=user.email;
  $('accountForm').hidden=true;$('signedInPanel').hidden=false;$('syncAccount').hidden=true;
  const active=savedChats.find(c=>c.id===activeChatId);
  if(active)renderSavedChat(active);else startFreshChat();
  saveStore();await flushCloud();
  $('accountStatus').textContent='Signed in. Your conversations sync to this account.';
}
$('accountToggle').onclick=()=>{$('accountPanel').hidden=!$('accountPanel').hidden;};
$('closeAccount').onclick=()=>{$('accountPanel').hidden=true;};
$('sendCode').onclick=async()=>{
  $('sendCode').disabled=true;$('accountStatus').textContent='Sending your sign-in code…';
  try{const d=await accountRequest('/code','POST',{email:$('accountEmail').value.trim()});$('accountStatus').textContent=d.message;$('codeFields').hidden=false;}
  catch(e){$('accountStatus').textContent=e.message;}
  finally{$('sendCode').disabled=false;}
};
$('accountForm').onsubmit=async e=>{
  e.preventDefault();if(conversation||busy||rec){$('accountStatus').textContent='End your voice session before switching accounts.';return;}
  $('verifyCode').disabled=true;
  try{
    const d=await accountRequest('/verify','POST',{email:$('accountEmail').value.trim(),code:$('accountCode').value.trim()});
    await loadAccount(d.user,$('includeDeviceChats').checked);$('accountCode').value='';
  }catch(error){$('accountStatus').textContent=error.message;}
  finally{$('verifyCode').disabled=false;}
};
$('syncAccount').onclick=async()=>{if(!accountUser||conversation||busy||rec)return;try{await loadAccount(accountUser);}catch(e){$('accountStatus').textContent=e.message;}};
$('signOut').onclick=async()=>{
  if(conversation||busy||rec){$('accountStatus').textContent='End your voice session before signing out.';return;}
  if(cloudWriting){$('accountStatus').textContent='Sync is still finishing. Try signing out in a moment.';return;}
  await flushCloud();
  if(cloudDirty){$('accountStatus').textContent='Sync your pending changes or export this chat before signing out.';return;}
  try{
    await accountRequest('/logout','POST',{});
    localStorage.removeItem(accountStorageKey);localStorage.removeItem(accountStorageKey+':pending');
    accountUser=null;accountStorageKey=null;cloudReady=false;cloudRevision=0;
    const guestCopy=localStorage.getItem(STORAGE_KEY);
    savedChats=[];history=[];activeChatId=null;startFreshChat();
    if(guestCopy)localStorage.setItem(STORAGE_KEY,guestCopy);restoreConversations();
    $('accountToggle').textContent='Sign in';$('accountForm').hidden=false;$('signedInPanel').hidden=true;
    $('accountStatus').textContent='Signed out. Your account history is kept online.';
  }catch(e){$('accountStatus').textContent=e.message;}
};
async function initAccount(){
  try{
    const d=await accountRequest('');
    $('accountToggle').hidden=!d.enabled;
    if(d.user)await loadAccount(d.user);
  }catch(e){$('accountStatus').textContent='Account connection unavailable. Device-saved conversations remain available.';}
}
initAccount();
