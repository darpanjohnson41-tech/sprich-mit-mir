'use strict';
let installPrompt;
const installButton=document.getElementById('installApp');
if(window.matchMedia('(display-mode: standalone)').matches||navigator.standalone)document.getElementById('installPanel').hidden=true;
window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();installPrompt=event;installButton.hidden=false;});
installButton.onclick=async()=>{if(!installPrompt)return;await installPrompt.prompt();await installPrompt.userChoice;installPrompt=null;installButton.hidden=true;};
window.addEventListener('appinstalled',()=>{document.getElementById('installPanel').hidden=true;});
if('serviceWorker' in navigator)window.addEventListener('load',()=>{navigator.serviceWorker.register('/sw.js').catch(()=>{});});
window.addEventListener('offline',()=>{document.getElementById('status').textContent='You are offline. Saved chats remain on this device; reconnect to speak or send.';});

// Move the original controls, retaining their state and event handlers.
const mobileLayout=window.matchMedia('(max-width: 850px)');
const sidebar=document.getElementById('mobileSidebar');
const sidebarContent=document.getElementById('sidebarContent');
const sidebarItems=[];
function arrangeMobile(){
  if(mobileLayout.matches){
    if(sidebarItems.length)return;
    for(const selector of ['.level-control','.saved-bar','#settingsToggle','#settings','#accountToggle','#accountPanel','.conversation-suggestions','#importPanel','#installPanel','main > footer']){
      const element=document.querySelector(selector);
      if(!element)continue;
      const marker=document.createComment('desktop position');
      element.before(marker);sidebarItems.push({element,marker});sidebarContent.append(element);
    }
  }else{
    if(sidebar.open)sidebar.close();
    for(const {element,marker} of sidebarItems){marker.replaceWith(element);}
    sidebarItems.length=0;
  }
}
document.getElementById('mobileMenu').onclick=()=>sidebar.showModal();
document.getElementById('closeSidebar').onclick=()=>sidebar.close();
sidebar.addEventListener('click',event=>{if(event.target===sidebar){const r=sidebar.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)sidebar.close();}});
mobileLayout.addEventListener('change',arrangeMobile);
arrangeMobile();
