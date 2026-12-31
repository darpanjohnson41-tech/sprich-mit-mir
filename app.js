'use strict';
const $ = id => document.getElementById(id);
let history = [], lastReply = 'Hallo! Wie war dein Tag heute?';
let busy = false, rec = null, recordingBusy = false, voices = [], pendingAudio = null;
let latestCorrection = '';
let conversation=false, conversationEpoch=0, turnController=null;
let conversationStream=null, conversationContext=null;
let screenLock=null, audioWarning='', captureRecoveries=0;
let playbackContext=null, playbackSource=null, speechController=null, finishSpeech=null, speechEpoch=0;
const synth = window.speechSynthesis;
const WORDS = /[\p{L}]+(?:['’-][\p{L}]+)*/gu;
function status(text) { $('status').textContent = text; }
function refreshVoices() {
  voices = synth ? synth.getVoices().filter(v => /^de(?:-|$)/i.test(v.lang)) : [];
  $('voice').replaceChildren();
  voices.forEach((v,i) => {const o=document.createElement('option');o.value=i;o.textContent=v.name;$('voice').append(o);});
  if (!voices.length) {const o=document.createElement('option');o.textContent='German cloud voice';$('voice').append(o);}
}
refreshVoices();
if (synth) synth.onvoiceschanged = refreshVoices;

function stopAudio(){
  speechEpoch++;speechController?.abort();speechController=null;
  try{playbackSource?.stop();}catch(e){}
  playbackSource=null;synth?.cancel();finishSpeech?.(false);finishSpeech=null;
}
function unlockAudio(){
  const Context=window.AudioContext||window.webkitAudioContext;
  if(Context&&!playbackContext)playbackContext=new Context();
  return playbackContext?.resume();
}
async function speak(text){
  stopAudio();const token=speechEpoch;
  if(!text?.trim())return false;
  if(voices.length&&synth){
    const played=await new Promise(resolve=>{
      const clock=setTimeout(()=>{synth.cancel();done(false);},Math.max(15000,text.length*140));
      const done=ok=>{clearTimeout(clock);if(finishSpeech===done)finishSpeech=null;resolve(ok);};
      finishSpeech=done;
      const u=new SpeechSynthesisUtterance(text);
      u.voice=voices[Number($('voice').value)||0];u.lang=u.voice.lang;
      u.rate=Number($('rate').value)||.9;
      u.onend=()=>done(true);
      u.onerror=()=>{status('German playback stopped. You can replay the sentence.');done(false);};
      synth.speak(u);
    });
    if(played||token!==speechEpoch)return played;
    // Recover from a failed native voice using German cloud playback.
  }
  try{
    await unlockAudio();
    const controller=new AbortController();speechController=controller;
    const d=await api('/api/speech',{text},45000,controller);
    if(token!==speechEpoch)return false;
    const bytes=Uint8Array.from(atob(d.audio),c=>c.charCodeAt(0));
    const buffer=await playbackContext.decodeAudioData(bytes.buffer);
    if(token!==speechEpoch)return false;
    return await new Promise(resolve=>{
      const source=playbackContext.createBufferSource();playbackSource=source;
      source.buffer=buffer;source.playbackRate.value=Number($('rate').value)||.9;
      source.connect(playbackContext.destination);
      const clock=setTimeout(()=>{try{source.stop();}catch(e){}done(false);},(buffer.duration/source.playbackRate.value+4)*1000);
      const done=ok=>{clearTimeout(clock);if(finishSpeech===done)finishSpeech=null;if(playbackSource===source)playbackSource=null;resolve(ok);};
      finishSpeech=done;source.onended=()=>done(true);source.start();
    });
  }catch(e){if(token===speechEpoch)status(e.message||'German audio unavailable. Please try again.');return false;}
}
function voiceState(state){
  $('conversationToggle').setAttribute('aria-pressed',String(conversation));
  $('conversationToggle').setAttribute('aria-label',conversation?'End voice conversation':'Start voice conversation');
  $('conversationToggle').setAttribute('data-state',state);
  $('conversationState').textContent={idle:'Start a conversation',listening:'Your turn — I’m listening',thinking:'Preparing your reply',speaking:'Sprich is speaking',starting:'Starting your session'}[state];
  $('conversationHint').textContent=conversation?'Conversation stays on. Tap the circle only when you want to end.':'Tap once to begin. Speak naturally, then pause for a reply.';
}
async function endConversation(message='Voice conversation ended.'){
  conversation=false;conversationEpoch++;turnController?.abort();stopAudio();voiceState('idle');
  if(rec&&!rec.stopping)await stopRecording(false);
  await screenLock?.release().catch(()=>{});screenLock=null;
  const stream=conversationStream,ctx=conversationContext;conversationStream=null;conversationContext=null;
  stream?.getTracks().forEach(t=>t.stop());if(ctx&&ctx.state!=='closed')await ctx.close();
  status(message);controls();
}
$('conversationToggle').onclick=async()=>{
  if(conversation){await endConversation();return;}
  if(busy||recordingBusy||rec)return;
  conversation=true;captureRecoveries=0;conversationEpoch++;voiceState('starting');
  const startEpoch=conversationEpoch;
  if(navigator.wakeLock){navigator.wakeLock.request('screen').then(lock=>{if(conversation&&conversationEpoch===startEpoch)screenLock=lock;else lock.release();}).catch(()=>{});}
  // Unlock playback during the user's click for mobile browsers.
  try{await unlockAudio();}catch(e){}
  if(!conversation)return;
  $('message').value='';await startRecording();
  if(!rec&&conversation)await endConversation('Microphone could not start. Check its permission and try again.');
};
async function finishVoiceTurn(){
  const session=rec,epoch=conversationEpoch;
  if(!conversation||!session||session.stopping)return;
  voiceState('thinking');
  await stopRecording(true);
  if(!conversation||epoch!==conversationEpoch)return;
  const payload=session.voicePayload;
  if(!payload){$('message').value='';await startRecording();return;}
  const ok=await send(payload,epoch);
  if(!conversation||epoch!==conversationEpoch)return;
  if(!ok){status('That turn could not be completed. I’m still listening — please try again.');}
  $('message').value='';voiceState('listening');
  await startRecording();
  if(!rec&&conversation)await endConversation('Microphone could not restart. Check microphone access and tap to resume.');
  else if(!ok)status('The last turn failed. Your session is still on; please try again.');
}
$('settingsToggle').onclick = () => {
  const open = $('settings').hidden;
  $('settings').hidden = !open;
  $('settingsToggle').setAttribute('aria-expanded', String(open));
};
$('testVoice').onclick=()=>speak('Hallo! Schön, dass du da bist.');
$('replay').onclick=()=>speak(lastReply);
$('stop').onclick=()=>conversation?endConversation():stopAudio();
function bubble(role, text, label) {
  const a=document.createElement('article'); a.className=role;
  const s=document.createElement('small');s.textContent=label || (role==='user'?'YOU':'SPRICH');
  const p=document.createElement('p');p.textContent=text;
  a.append(s,p);$('chat').append(a);
  $('chat').scrollTop=$('chat').scrollHeight;
  return a;
}
function controls(){
  const locked=busy||recordingBusy;
  $('conversationToggle').disabled=!conversation&&(locked||!!rec);
  $('savedChats').disabled=locked||!!rec||conversation;
  $('deleteChat').disabled=locked||!!rec||conversation||!activeChatId;
  for(const id of ['suggestDay','suggestRoleplay','suggestImprove'])$(id).disabled=locked||!!rec||conversation;
  $('send').disabled=locked||!!rec;
  $('record').disabled=locked||conversation;
  $('reset').disabled=locked||!!rec;
  $('message').disabled=busy;
  $('message').readOnly=!!rec||recordingBusy;
  $('inputMode').disabled=locked||!!rec;
  $('level').disabled=locked||!!rec;
  for(const id of ['replay','testVoice','pronounceWord','listenCorrection'])$(id).disabled=!!rec||recordingBusy||conversation;
  $('cancelRecord').hidden=!rec||conversation;
  $('record').hidden=conversation;
  $('cancelRecord').disabled=recordingBusy;
  $('retryAudio').disabled=locked||!!rec;
}
function showFeedback(original,feedback){
  $('feedbackEmpty').hidden=true;$('feedbackContent').hidden=false;
  $('originalSentence').textContent=original;
  $('changes').replaceChildren();
  latestCorrection=feedback?.corrected||'';
  $('correctedSentence').textContent=latestCorrection||'No correction available.';
  $('listenCorrection').hidden=!latestCorrection;
  $('feedbackExplanation').textContent=feedback?.explanation||'The feedback could not be loaded for this message. Try sending the sentence again.';
  $('feedbackBadge').textContent=feedback?.status==='correct'?'Looks good':feedback?.status==='corrected'?'Review':feedback?.status==='unclear'?'Please clarify':'Unavailable';
  $('feedbackBadge').className='badge '+(feedback?.status==='correct'?'good':'review');
  for(const change of feedback?.changes||[]){
    const item=document.createElement('div');item.className='change';
    const line=document.createElement('p'),before=document.createElement('del'),after=document.createElement('ins'),reason=document.createElement('small');
    before.textContent=change.before;after.textContent=change.after;reason.textContent=change.reason;
    line.append(before,document.createTextNode(' → '),after);item.append(line,reason);$('changes').append(item);
  }
}
$('listenCorrection').onclick=()=>speak(latestCorrection);
$('level').onchange=()=>{$('levelHint').textContent={
  'A2.2':'Short sentences, familiar topics and clear explanations.',
  'B1':'Everyday opinions, experiences and connected conversation.',
  'B2':'More detail, nuanced opinions and a wider vocabulary.'
}[$('level').value];};
const meaningCache=new Map(), meaningRequests=new Map();
let selectedWord=null, wordRequest=0, selectedPronunciation="";
function closeWord(restoreFocus=false){
  wordRequest++;
  const previous=selectedWord;
  previous?.setAttribute('aria-expanded','false');
  selectedWord=null;$('wordCard').hidden=true;
  if(restoreFocus)previous?.focus();
}
$('closeWord').onclick=()=>closeWord(true);
$('pronounceWord').onclick=()=>{if(selectedWord)speak(selectedPronunciation||selectedWord.textContent);};
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeWord(true);});
document.addEventListener('click',e=>{
  if(!e.target.closest('.word-help')&&!e.target.closest('#wordCard'))closeWord();
});
function installWordHelp(article, sentence) {
  const p=article.querySelector('p');p.replaceChildren();
  let last=0;
  for(const m of sentence.matchAll(WORDS)){
    p.append(document.createTextNode(sentence.slice(last,m.index)));
    const el=document.createElement('button');
    el.type='button';el.className='word-help';el.textContent=m[0];
    el.setAttribute('aria-label',m[0]+' — English meaning and pronunciation');
    el.setAttribute('aria-controls','wordCard');el.setAttribute('aria-expanded','false');
    // Use nearby context for long replies, while allowing every word to be clicked.
    const context=sentence.slice(Math.max(0,m.index-500),m.index+700);
    el.onclick=()=>openWord(el,context);
    p.append(el);last=m.index+m[0].length;
  }
  p.append(document.createTextNode(sentence.slice(last)));
}
async function lookupMeaning(word,sentence){
  const key=JSON.stringify([sentence,word.toLocaleLowerCase('de')]);
  if(meaningCache.has(key))return meaningCache.get(key);
  if(meaningRequests.has(key))return meaningRequests.get(key);
  const pending=(async()=>{
    const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),35000);
    try{
      const r=await fetch('/api/glossary',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({sentence,words:[word]}),signal:controller.signal});
      const d=await r.json();
      if(!r.ok)throw new Error(d.error||'Translation unavailable. Tap the word to retry.');
      const meaning=d.meanings?.[word.toLocaleLowerCase('de')];
      if(!meaning)throw new Error('No meaning received. Tap the word to retry.');
      if(meaningCache.size>=300)meaningCache.clear();
      const entry={meaning,form:d.forms?.[word.toLocaleLowerCase('de')]};meaningCache.set(key,entry);return entry;
    }finally{clearTimeout(timeout);meaningRequests.delete(key);}
  })();
  meaningRequests.set(key,pending);return pending;
}

const dictionaryCache=new Map();
async function loadDictionary(word,requestId){
  $('dictionaryMeaning').textContent='Checking German dictionary…';
  $('dictionarySource').hidden=true;
  try{
    let d=dictionaryCache.get(word);
    if(!d){d=await api('/api/dictionary',{word},16000);if(d.definitions?.length){if(dictionaryCache.size>=300)dictionaryCache.clear();dictionaryCache.set(word,d);}}
    if(requestId!==wordRequest)return;
    $('dictionaryMeaning').replaceChildren();
    if(!d.definitions?.length){$('dictionaryMeaning').textContent='No German dictionary entry found for this form.';return;}
    for(const item of d.definitions.slice(0,4)){
      const p=document.createElement('p');p.textContent=item.partOfSpeech+': '+item.definition;$('dictionaryMeaning').append(p);
    }
    $('dictionarySource').href=d.url;$('dictionarySource').hidden=false;
  }catch(e){if(requestId===wordRequest)$('dictionaryMeaning').textContent='Dictionary unavailable. Close and tap the word to retry.';}
}

async function openWord(el,sentence){
  if(selectedWord===el){closeWord();return;}
  closeWord();selectedWord=el;const requestId=++wordRequest;
  el.setAttribute('aria-expanded','true');
  $('selectedWord').textContent=el.textContent;selectedPronunciation=el.textContent;
  $('wordForms').textContent='';
  $('wordMeaning').textContent='Loading English meaning…';
  $('wordCard').hidden=false;
  loadDictionary(el.textContent,requestId);
  try{
    const meaning=await lookupMeaning(el.textContent,sentence);
    if(requestId===wordRequest){
      $('wordMeaning').textContent=meaning.meaning;
      const f=meaning.form;
      if(f?.isNoun){
        const noun=[f.article,f.lemma].filter(Boolean).join(' ');
        $('wordForms').textContent=(noun||'Noun form unavailable')+' · Plural: '+(f.plural||'not confirmed');
        if(noun)selectedPronunciation=noun;
      }else if(f?.lemma){$('wordForms').textContent='Base form: '+f.lemma;}
    }
  }catch(e){
    if(requestId===wordRequest)$('wordMeaning').textContent=e.name==='AbortError'
      ?'Translation timed out. Close and tap the word to retry.':e.message;
  }
}

function learningNotes(){
  const corrections=history.filter(m=>m.role==='user'&&m.feedback?.status==='corrected').slice(-8)
    .map(m=>({original:m.text,corrected:m.feedback.corrected,reason:m.feedback.explanation}));
  const earlier=history.slice(0,4).map(m=>({role:m.role,text:m.text}));
  return JSON.stringify({earlierContext:earlier,practiceTargets:corrections}).slice(0,6000);
}

async function send(payload,epoch=null){
  if(busy||rec||recordingBusy)return false;
  closeWord();busy=true;controls();stopAudio();
  const userArticle=bubble('user',payload.text||'Transcribing your German…');
  const waitArticle=bubble('model','Thinking…');waitArticle.classList.add('pending');
  $('feedbackBadge').textContent='Checking…';status('Preparing your reply and sentence notes…');
  try{
    turnController=new AbortController();
    const d=await chatRequest({...payload,learningNotes:learningNotes(),history:history.slice(-60).map(({role,text})=>({role,text})),level:$('level').value},turnController,epoch);
    if(epoch!==null&&(!conversation||epoch!==conversationEpoch)){waitArticle.remove();userArticle.remove();return false;}
    payload.text=payload.text||d.transcript?.trim();
    if(!payload.text)throw Error('No clear German speech detected. Please try again.');
    waitArticle.classList.remove('pending');installWordHelp(waitArticle,d.reply);
    installWordHelp(userArticle,payload.text);
    const review=document.createElement('button');review.className='quiet';review.textContent='Sentence notes';
    review.onclick=()=>showFeedback(payload.text,d.feedback);userArticle.append(review);
    showFeedback(payload.text,d.feedback);
    history.push({role:'user',text:payload.text,feedback:d.feedback},{role:'model',text:d.reply});
    persistConversation();
    lastReply=d.reply;$('chat').scrollTop=$('chat').scrollHeight;
    status('Click a German word for its meaning and pronunciation.');
    if(epoch!==null){
      voiceState('speaking');const played=await speak(lastReply);
      if(!conversation||epoch!==conversationEpoch)return false;
      audioWarning=played?'':'Audio could not play. Read the reply above; I’m still listening.';
      $('voiceNotice').textContent=audioWarning;$('voiceNotice').hidden=!audioWarning;
    }
    else if($('autoSpeak').checked)speak(lastReply);
    return true;
  }catch(e){waitArticle.remove();userArticle.remove();$('feedbackBadge').textContent='Not checked';status(e.message);return false;}
  finally{busy=false;turnController=null;controls();}
}

async function chatRequest(payload,controller,epoch){
  for(let attempt=0;attempt<2;attempt++){
    try{return await api('/api/chat',payload,60000,controller);}
    catch(e){
      if(controller.signal.aborted||attempt||epoch===null||!(e.status===429||e.status>=500||e instanceof TypeError))throw e;
      const delay=e.status===429||/quota|minute/i.test(e.message)?60000:2500;
      voiceState('thinking');status(delay===60000?'Service limit reached. Session stays on; retrying in one minute.':'Connection interrupted. Retrying this turn automatically…');
      await new Promise((resolve,reject)=>{
        const cancel=()=>{clearTimeout(clock);reject(Error('Conversation ended.'));};
        const clock=setTimeout(()=>{controller.signal.removeEventListener('abort',cancel);resolve();},delay);
        controller.signal.addEventListener('abort',cancel,{once:true});
      });
      if(!conversation||epoch!==conversationEpoch)throw Error('Conversation ended.');
    }
  }
}

async function api(url,payload,timeout=40000,controller=new AbortController()){
  const clock=setTimeout(()=>controller.abort(),timeout);
  try{
    const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:controller.signal});
    const d=await r.json();if(!r.ok){const error=Error(d.error||'The request failed. Please try again.');error.status=r.status;throw error;}
    return d;
  }catch(e){if(e.name==='AbortError')throw Error('The request timed out. Your text is still here. Please retry.');throw e;}
  finally{clearTimeout(clock);}
}
$('form').onsubmit=async e=>{e.preventDefault();const text=$('message').value.trim();if(text&&await send({text}))$('message').value='';};
$('reset').onclick=()=>{persistConversation();startFreshChat();};
function wav(chunks,rate){
  const n=chunks.reduce((a,c)=>a+c.length,0),b=new ArrayBuffer(44+n*2),v=new DataView(b);
  const str=(i,s)=>{for(let j=0;j<s.length;j++)v.setUint8(i+j,s.charCodeAt(j));};
  str(0,'RIFF');v.setUint32(4,36+n*2,true);str(8,'WAVE');str(12,'fmt ');
  v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
  v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);
  v.setUint16(34,16,true);str(36,'data');v.setUint32(40,n*2,true);
  let o=44;
  for(const c of chunks)for(const x of c){const s=Math.max(-1,Math.min(1,x));v.setInt16(o,s<0?s*32768:s*32767,true);o+=2;}
  return new Blob([b],{type:'audio/wav'});
}
function blobBase64(blob){
  return new Promise((resolve,reject)=>{const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result).split(',')[1]);
    reader.onerror=()=>reject(Error('The recording could not be read.'));reader.readAsDataURL(blob);});
}
const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;
function captureText(session,text){
  if(session.cancelled)return;
  $('message').value=[session.base,text.trim()].filter(Boolean).join(' ').slice(0,4000);
  $('message').scrollTop=$('message').scrollHeight;
}
function serverFallback(session){
  if(rec!==session||session.stopping||session.cancelled||session.engine==='server')return;
  session.engine='server';
  try{session.recognition?.abort();}catch(e){}
  status('Audio transcription active. Text updates in short intervals; keep speaking.');
  scheduleSnapshot(session,800);
}
function scheduleSnapshot(session,delay=6000){
  clearTimeout(session.poll);
  if(rec===session&&!session.stopping&&!session.cancelled)session.poll=setTimeout(()=>snapshot(session),delay);
}
async function snapshot(session){
  if(rec!==session||session.stopping||session.inflight||session.cancelled)return;
  if(session.samples<session.rate*.8||(session.automatic&&session.voicedSamples<session.rate*.3)){scheduleSnapshot(session);return;}
  session.inflight=true;const controller=new AbortController();session.controller=controller;
  try{
    const blob=wav(session.chunks,session.rate);
    const d=await api('/api/transcribe',{audio:await blobBase64(blob),audioMime:'audio/wav'},30000,controller);
    if(rec===session&&!session.stopping&&!session.cancelled){
      captureText(session,d.transcript||'');
      status(session.automatic?'Listening. Your German transcript updates here.':'Transcribing in intervals. Stop when finished, then review and send.');
    }
  }catch(e){if(rec===session&&!session.stopping&&!session.cancelled)status('Transcription delayed. Your recording is kept; stop to retry the full recording.');}
  finally{session.inflight=false;if(session.controller===controller)session.controller=null;scheduleSnapshot(session);}
}
async function startRecording(){
  if(busy||rec||recordingBusy)return;
  if(!window.isSecureContext||!navigator.mediaDevices?.getUserMedia){
    status('Microphone access is unavailable here. Open this site in Safari or Chrome using HTTPS.');return;
  }
  const epoch=conversationEpoch,automatic=conversation;
  recordingBusy=true;controls();closeWord();stopAudio();
  let stream,ctx;
  try{
    if(automatic&&conversationStream?.getTracks().some(t=>t.readyState==='ended')){conversationStream=null;}
    if(automatic&&conversationContext?.state==='closed')conversationContext=null;
    stream=automatic&&conversationStream?conversationStream:await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
    if(document.hidden||(automatic&&(!conversation||epoch!==conversationEpoch))){stream.getTracks().forEach(t=>t.stop());status('Recording cancelled because the tab is hidden.');return;}
    const Context=window.AudioContext||window.webkitAudioContext;
    if(automatic&&conversationContext)ctx=conversationContext;
    else{try{ctx=new Context({sampleRate:16000});}catch(e){ctx=new Context();}}
    await ctx.resume();
    if(automatic&&(!conversation||epoch!==conversationEpoch)){stream.getTracks().forEach(t=>t.stop());await ctx.close();return;}
    if(automatic){conversationStream=stream;conversationContext=ctx;}
    stream.getTracks().forEach(t=>{t.enabled=true;});
    const source=ctx.createMediaStreamSource(stream),node=ctx.createScriptProcessor(4096,1,1);
    const session={stream,ctx,source,node,chunks:[],samples:0,rate:ctx.sampleRate,base:$('message').value.trim(),engine:'starting',lastResult:Date.now(),stopping:false,cancelled:false};
    session.automatic=automatic;session.voicedSamples=0;session.silenceSamples=0;session.lastFrame=Date.now();
    if(automatic)session.health=setTimeout(()=>checkCapture(session),3000);
    rec=session;if(automatic)voiceState('listening');pendingAudio=null;$('audioRetry').hidden=true;
    // A complete WAV snapshot is used, never an undecodable middle chunk of WebM.
    node.onaudioprocess=e=>{
      if(session.stopping||session.cancelled)return;
      session.lastFrame=Date.now();
      const remaining=Math.ceil(session.rate*45)-session.samples;
      if(remaining<=0)return;
      const chunk=new Float32Array(e.inputBuffer.getChannelData(0)).slice(0,remaining);
      session.chunks.push(chunk);session.samples+=chunk.length;
      if(session.automatic){
        const rms=Math.sqrt(chunk.reduce((sum,v)=>sum+v*v,0)/chunk.length);
        if(rms>.012){session.voicedSamples+=chunk.length;session.silenceSamples=0;}
        else session.silenceSamples+=chunk.length;
        if(session.voicedSamples>=session.rate*.3&&session.silenceSamples>=session.rate*1.8){
          finishVoiceTurn();
        }else if(session.samples>=session.rate*30&&session.voicedSamples<session.rate*.3){
          // Keep waiting without accumulating an unbounded silent recording.
          session.chunks=[];session.samples=0;session.silenceSamples=0;
          status('Still listening. Take your time — no need to tap again.');
        }
      }
    };
    source.connect(node);node.connect(ctx.destination);
    $('record').textContent='Stop recording';$('record').classList.add('recording');
    const limit=()=>{
      if(rec!==session||session.stopping)return;
      if(!session.automatic){stopRecording();return;}
      if(session.voicedSamples>=session.rate*.3||session.hasNativeResult){finishVoiceTurn();return;}
      session.chunks=[];session.samples=0;session.silenceSamples=0;
      session.limit=setTimeout(limit,45000);
    };
    session.limit=setTimeout(limit,45000);
    if($('inputMode').value==='auto'&&Recognition){
      session.engine='native';
      try{
        const recognition=new Recognition();session.recognition=recognition;
        recognition.lang='de-DE';recognition.continuous=true;recognition.interimResults=true;
        recognition.onresult=e=>{
          if(rec!==session||session.engine!=='native'||session.cancelled)return;
          session.lastResult=Date.now();session.hasNativeResult=true;
          if(session.automatic)session.voicedSamples=Math.max(session.voicedSamples,session.rate*.3);
          captureText(session,Array.from(e.results,r=>r[0].transcript).join(' '));
          status(session.automatic?'Listening. Pause briefly when you finish your sentence.':'Live dictation active. Stop when finished, then review and send.');
        };
        recognition.onerror=()=>serverFallback(session);
        recognition.onend=()=>{if(!session.stopping)serverFallback(session);};
        recognition.start();status('Listening… Your German text will appear here.');
        const watchdog=()=>{
          if(rec!==session||session.stopping||session.engine!=='native')return;
          if(Date.now()-session.lastResult>8000){serverFallback(session);return;}
          session.watchdog=setTimeout(watchdog,2000);
        };
        session.watchdog=setTimeout(watchdog,8000);
      }catch(e){serverFallback(session);}
    }else{serverFallback(session);}
  }catch(e){
    stream?.getTracks().forEach(t=>t.stop());if(ctx)await ctx.close();
    rec=null;status(e.name==='NotAllowedError'?'Microphone permission was denied. Allow it in the address bar, then try again.':'Microphone could not start. Check the microphone, or open the site in Safari or Chrome.');
  }finally{recordingBusy=false;controls();}
}
async function checkCapture(session){
  if(rec!==session||session.stopping||!conversation||document.hidden)return;
  const stalled=Date.now()-session.lastFrame>8000;
  if(stalled||session.stream.getTracks().some(t=>t.readyState==='ended')){
    if(++captureRecoveries>2){await endConversation('Microphone interrupted. Tap the circle to reconnect.');return;}
    const epoch=conversationEpoch;
    // Keep any partial utterance available for manual recovery before replacing the stream.
    if(session.samples>session.rate*.3)pendingAudio={blob:wav(session.chunks,session.rate),base:session.base};
    const retained=pendingAudio;
    await stopRecording(false);
    session.stream.getTracks().forEach(t=>t.stop());
    if(session.ctx.state!=='closed')await session.ctx.close().catch(()=>{});
    conversationStream=null;conversationContext=null;
    if(conversation&&epoch===conversationEpoch){
      await startRecording();
      pendingAudio=retained;$('audioRetry').hidden=!retained;
      status('Microphone reconnected. Please repeat your last sentence.');
      if(!rec)await endConversation('Tap the circle to reconnect your microphone.');
    }
    return;
  }
  if(session.ctx.state==='suspended'||session.ctx.state==='interrupted')session.ctx.resume().catch(()=>{});
  session.health=setTimeout(()=>checkCapture(session),3000);
}
async function transcribeFinal(blob,baseText){
  pendingAudio={blob,base:baseText};$('audioRetry').hidden=true;
  const d=await api('/api/transcribe',{audio:await blobBase64(blob),audioMime:'audio/wav'},55000);
  captureText({base:baseText},d.transcript||'');
  pendingAudio=null;
  status(d.transcript?.trim()?'Transcription ready. Check the text, then send your message.':'No clear speech was detected. Please try again.');
}
async function stopRecording(keep=true){
  const session=rec;if(!session||session.stopping)return;
  session.stopping=true;session.cancelled=!keep;recordingBusy=true;controls();
  clearTimeout(session.limit);clearTimeout(session.poll);clearTimeout(session.watchdog);clearTimeout(session.health);
  session.controller?.abort();
  try{
    if(session.recognition){
      if(keep&&session.engine==='native'){
        // Give native recognition a short window to deliver its final words.
        await new Promise(resolve=>{
          const timeout=setTimeout(resolve,1200);
          session.recognition.onend=()=>{clearTimeout(timeout);resolve();};
          try{session.recognition.stop();}catch(e){clearTimeout(timeout);resolve();}
        });
      }
      try{session.recognition.abort();}catch(e){}
    }
    session.node.disconnect();session.source.disconnect();
    if(session.automatic){session.stream.getTracks().forEach(t=>{t.enabled=false;});}
    else{session.stream.getTracks().forEach(t=>t.stop());await session.ctx.close();}
    rec=null;
    if(!keep){$('message').value=session.base;status('Recording cancelled.');return;}
    if(session.automatic){
      if(session.engine==='native'&&session.hasNativeResult){
        session.voicePayload={text:$('message').value.trim()};
      }else{
        session.voicePayload={audio:await blobBase64(wav(session.chunks,session.rate)),audioMime:'audio/wav'};
      }
      return;
    }
    if(session.engine==='native'&&session.hasNativeResult){status('Review the transcript, then send your message.');return;}
    const blob=wav(session.chunks,session.rate);
    if(session.samples<session.rate*.3){status('Recording too short. Please try again.');return;}
    status('Finishing your transcription…');
    await transcribeFinal(blob,session.base);
  }catch(e){status(e.message||'Transcription failed. Please retry.');$('audioRetry').hidden=!pendingAudio;}
  finally{
    session.cancelled=true;
    if(!session.automatic)session.stream.getTracks().forEach(t=>t.stop());
    rec=null;recordingBusy=false;$('record').textContent='Dictate a message';$('record').classList.remove('recording');controls();
  }
}
$('record').onclick=()=>rec?stopRecording():startRecording();
$('cancelRecord').onclick=()=>stopRecording(false);
$('retryAudio').onclick=async()=>{
  if(!pendingAudio||busy||rec||recordingBusy)return;
  const retained=pendingAudio;recordingBusy=true;controls();status('Retrying transcription…');
  try{await transcribeFinal(retained.blob,retained.base);}
  catch(e){status(e.message);$('audioRetry').hidden=false;}
  finally{recordingBusy=false;controls();}
};
document.addEventListener('visibilitychange',()=>{if(document.hidden){if(conversation)endConversation('Conversation paused because you left the tab.');else if(rec&&!rec.stopping)stopRecording(false);}});

const STORAGE_KEY='sprich.conversations.v1';
let savedChats=[],activeChatId=null,storageReady=true;
function newChatId(){return Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,10);}
function saveStore(){
  try{localStorage.setItem(typeof accountStorageKey!=='undefined'&&accountStorageKey?accountStorageKey:STORAGE_KEY,JSON.stringify({version:1,activeChatId,chats:savedChats.slice(0,20)}));
    $('saveState').textContent='Saved on this device';storageReady=true;
    if(typeof scheduleCloudSave==='function')scheduleCloudSave();
  }catch(e){storageReady=false;$('saveState').textContent='Saving unavailable — keep this tab open';}
}
function refreshSavedChats(){
  $('savedChats').replaceChildren();
  const current=document.createElement('option');current.value='';current.textContent='Continue a saved conversation…';$('savedChats').append(current);
  for(const chat of savedChats){
    const o=document.createElement('option');o.value=chat.id;o.textContent=chat.title;$('savedChats').append(o);
  }
  $('savedChats').value=activeChatId||'';
  $('deleteChat').disabled=!activeChatId||conversation||busy||!!rec;
}
function persistConversation(){
  if(!history.length)return;
  if(!activeChatId)activeChatId=newChatId();
  const chat={id:activeChatId,title:history.find(m=>m.role==='user')?.text.slice(0,65)||'German practice',
    updated:Date.now(),level:$('level').value,messages:history.slice(-200)};
  savedChats=[chat,...savedChats.filter(c=>c.id!==activeChatId)].slice(0,20);
  saveStore();refreshSavedChats();
}
function renderSavedChat(chat){
  history=chat.messages.slice();activeChatId=chat.id;
  closeWord();stopAudio();$('chat').replaceChildren();$('message').value='';
  $('level').value=chat.level||'A2.2';$('level').onchange();
  $('feedbackEmpty').hidden=true;$('feedbackContent').hidden=true;$('feedbackBadge').textContent='Ready';
  for(const message of history){
    const article=bubble(message.role,message.text);installWordHelp(article,message.text);
    if(message.role==='user'&&message.feedback){
      const review=document.createElement('button');review.className='quiet';review.textContent='Sentence notes';
      review.onclick=()=>showFeedback(message.text,message.feedback);article.append(review);
    }
  }
  lastReply=[...history].reverse().find(m=>m.role==='model')?.text||'Worüber möchtest du sprechen?';
  const latest=[...history].reverse().find(m=>m.role==='user');
  if(latest)showFeedback(latest.text,latest.feedback);
  $('saveState').textContent='Restored on this device';refreshSavedChats();
  status('Your conversation is restored. Type a reply or tap the blue circle to continue.');
}
function restoreConversations(){
  try{
    const data=JSON.parse(localStorage.getItem(typeof accountStorageKey!=='undefined'&&accountStorageKey?accountStorageKey:STORAGE_KEY)||'null');
    if(!data||data.version!==1||!Array.isArray(data.chats))return;
    savedChats=data.chats.slice(0,20).filter(c=>c&&typeof c.id==='string'&&typeof c.title==='string'&&Array.isArray(c.messages))
      .map(c=>({...c,level:['A2.2','B1','B2'].includes(c.level)?c.level:'A2.2',
        messages:c.messages.slice(-200).filter(m=>m&&['user','model'].includes(m.role)&&typeof m.text==='string'&&m.text.length<=4000)
          .map(m=>({role:m.role,text:m.text,feedback:validSavedFeedback(m.feedback)}))}));
    const active=savedChats.find(c=>c.id===data.activeChatId);
    if(active)renderSavedChat(active);else refreshSavedChats();
  }catch(e){$('saveState').textContent='Saved conversations could not be restored';}
}
function validSavedFeedback(f){
  return f&&['correct','corrected','unclear'].includes(f.status)&&typeof f.corrected==='string'&&typeof f.explanation==='string'&&Array.isArray(f.changes)
    ?{status:f.status,corrected:f.corrected.slice(0,4000),explanation:f.explanation.slice(0,1600),
      changes:f.changes.filter(c=>c&&['before','after','reason'].every(k=>typeof c[k]==='string')).slice(0,3)}:null;
}
$('savedChats').onchange=()=>{
  if(conversation||busy||rec||recordingBusy)return;
  const chat=savedChats.find(c=>c.id===$('savedChats').value);if(chat){renderSavedChat(chat);saveStore();}
};
$('deleteChat').onclick=()=>{
  if(conversation||busy||rec||!activeChatId||!confirm('Delete this saved conversation from this device?'))return;
  savedChats=savedChats.filter(c=>c.id!==activeChatId);activeChatId=null;history=[];saveStore();startFreshChat();
};

function importConversation(){
  if(conversation||busy||rec)return;
  try{
    const parsed=JSON.parse($('importText').value),messages=Array.isArray(parsed)?parsed:parsed.messages;
    if(!Array.isArray(messages)||!messages.length||messages.length>200)throw Error('Use a conversation containing 1–200 messages.');
    if(messages.some(m=>!m||!['user','model'].includes(m.role)||typeof m.text!=='string'||m.text.length>4000))throw Error('The conversation format is not valid.');
    persistConversation();
    const chat={id:newChatId(),title:messages.find(m=>m.role==='user')?.text.slice(0,65)||'Imported conversation',
      level:'A2.2',messages:messages.map(m=>({role:m.role,text:m.text,feedback:validSavedFeedback(m.feedback)}))};
    renderSavedChat(chat);persistConversation();$('importText').value='';$('importPanel').open=false;
    status('Previous conversation imported and saved on this device.');
  }catch(e){status(e.message==='Unexpected end of JSON input'?'Paste an exported conversation first.':'Could not import: '+e.message);}
}
$('importChat').onclick=importConversation;
$('exportChat').onclick=()=>{
  if(!history.length)return;
  const url=URL.createObjectURL(new Blob([JSON.stringify({messages:history},null,2)],{type:'application/json'}));
  const link=document.createElement('a');link.href=url;link.download='sprich-conversation.json';link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
};

function startFreshChat(){
  activeChatId=null;history=[];closeWord();stopAudio();$('chat').replaceChildren();
  lastReply='Hallo! Was beschäftigt dich heute? Wir können auch eine Alltagssituation üben.';
  installWordHelp(bubble('model',lastReply),lastReply);
  $('feedbackEmpty').hidden=false;$('feedbackContent').hidden=true;$('feedbackBadge').textContent='Ready';
  $('message').value='';pendingAudio=null;$('audioRetry').hidden=true;
  saveStore();refreshSavedChats();status('New conversation. Your previous chats remain saved on this device.');
}
for(const [id,text] of [
  ['suggestDay','Frag mich nach meinem Tag und hilf mir, mehr auf Deutsch zu erzählen.'],
  ['suggestRoleplay','Lass uns eine Alltagssituation üben. Schlage mir zwei Situationen vor.'],
  ['suggestImprove','Wie kann ich mein Deutsch anhand unseres Gesprächs verbessern? Gib mir einen konkreten Tipp und lass mich üben.']
]){
  $(id).onclick=()=>{if(!conversation&&!busy&&!rec)send({text});};
}

const welcome=$('chat').querySelector('article.model');
if(welcome)installWordHelp(welcome,welcome.querySelector('p').textContent);
restoreConversations();
controls();

