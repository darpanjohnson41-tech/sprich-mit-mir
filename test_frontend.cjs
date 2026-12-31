'use strict';
const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
class Element{
 constructor(tag='div'){this.tag=tag;this.value='';this.children=[];this.attributes={};this.hidden=false;this.textContent='';this.classList={add(){},remove(){}};}
 append(...nodes){this.children.push(...nodes);}
 replaceChildren(...nodes){this.children=nodes;}
 setAttribute(k,v){this.attributes[k]=v;}
 focus(){this.focused=true;}
 querySelector(s){if(s==='article.model')return null;if(s.startsWith('option'))return this.option||(this.option=new Element());return this.children.find(e=>e.tag===s)||null;}
 remove(){}
}
function setup(supported=true,storage=new Map()){
 const ids={};const get=id=>ids[id]||(ids[id]=new Element());
 get('inputMode').value='auto';get('rate').value='0.9';get('wordCard').hidden=true;
 let calls=[],spoken=[],recognition,stopped=0,permissionCalls=0;
 const track={enabled:true,stop(){stopped++;}};
 const audioNode={connect(){},disconnect(){}};
 class AudioContext{constructor(){this.sampleRate=16000;}async resume(){}async close(){}createMediaStreamSource(){return{connect(){},disconnect(){}};}createScriptProcessor(){return audioNode;}}
 class FileReader{readAsDataURL(blob){blob.arrayBuffer().then(b=>{this.result='data:audio/wav;base64,'+Buffer.from(b).toString('base64');this.onload();});}}
 class Recognition{constructor(){recognition=this;}start(){this.onstart?.();}stop(){this.onend?.();}abort(){this.onend?.();}}
 const context=vm.createContext({console,Map,Set,Array,JSON,AbortController,Blob,FileReader,Date,
  localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},
  setTimeout:()=>1,clearTimeout(){},SpeechSynthesisUtterance:function(t){this.text=t;},
  window:{AudioContext,SpeechRecognition:supported?Recognition:undefined,speechSynthesis:{cancel(){},getVoices:()=>[{lang:'de-DE',name:'German'}],speak:u=>{spoken.push(u);if(context.autoEndSpeech)u.onend?.();}},isSecureContext:true},
  document:{getElementById:get,createElement:t=>new Element(t),createTextNode:t=>({textContent:t}),addEventListener(){}},
  navigator:{mediaDevices:{getUserMedia:async()=>{permissionCalls++;return{getTracks:()=>[track]};}}},confirm:()=>true,
  fetch:async(url,options)=>{calls.push({url,...options});return{ok:true,json:async()=>url.includes('dictionary')?{definitions:[{partOfSpeech:'Interjection',definition:'hello'}],url:'https://en.wiktionary.org/wiki/Hallo#German'}:url.includes('glossary')?{meanings:{hallo:'hello',tag:'day'}}:url.includes('transcribe')?{transcript:'Ich gehe einkaufen.'}:{reply:'Hallo!',transcript:'Hallo',feedback:{status:'correct',corrected:'Hallo',explanation:'No correction needed.',changes:[]}}};}
 });
 vm.runInContext(fs.readFileSync('static/app.js','utf8'),context);
 return{ids,get,context,calls,spoken,run:s=>vm.runInContext(s,context),recognition:()=>recognition,audioNode,stopped:()=>stopped,track,permissionCalls:()=>permissionCalls};
}
(async()=>{
 const s=setup();const {get,run}=s;
 const article=new Element('article'),p=new Element('p');article.append(p);
 s.context.article=article;run("installWordHelp(article,'Hallo, Tag!')");
 const words=p.children.filter(e=>e.tag==='button');assert.equal(words.length,2);assert.equal(s.calls.length,0);
 s.context.word=words[0];await run("openWord(word,'Hallo, Tag!')");
 assert.equal(get('wordMeaning').textContent,'hello');assert.equal(get('wordCard').hidden,false);
 assert.equal(s.calls.length,2);get('pronounceWord').onclick();assert.equal(s.spoken[0].text,'Hallo');assert.equal(s.spoken[0].lang,'de-DE');
 run('closeWord(true)');assert.equal(get('wordCard').hidden,true);assert.equal(words[0].focused,true);
 await run("openWord(word,'Hallo, Tag!')");assert.equal(s.calls.length,2);
 get('message').value='Heute';await run('startRecording()');
 assert.equal(s.recognition().lang,'de-DE');assert.equal(s.recognition().interimResults,true);
 s.recognition().onresult({results:[[{transcript:'gehe'}]]});assert.equal(get('message').value,'Heute gehe');
 s.recognition().onresult({results:[[{transcript:'gehe ich'}]]});assert.equal(get('message').value,'Heute gehe ich');
 assert.equal(get('send').disabled,true);await run('stopRecording()');
 assert.equal(get('send').disabled,false);assert.equal(get('message').readOnly,false);
 assert.equal(s.calls.length,2,'native dictation must not auto-send');
 get('message').value='';
 await run('startRecording()');s.recognition().onerror({error:'network'});
 assert.equal(run('rec.engine'),'server','native network errors must switch automatically');
 s.audioNode.onaudioprocess({inputBuffer:{getChannelData:()=>new Float32Array(16000).fill(.1)}});
 await run('snapshot(rec)');assert.equal(get('message').value,'Ich gehe einkaufen.');
 await run('stopRecording()');assert.equal(s.calls.at(-1).url,'/api/transcribe');
 assert.equal(get('message').value,'Ich gehe einkaufen.','full snapshot must replace, not duplicate words');
 assert.ok(s.stopped()>0);
 await run('startRecording()');await run('stopRecording(false)');
 assert.equal(get('message').value,'Ich gehe einkaufen.','cancel preserves original draft');
 const fallback=setup(false);await fallback.run('startRecording()');
 assert.equal(fallback.run('rec.engine'),'server');
 await fallback.run('stopRecording(false)');
 await run("send({text:'Hallo'})");
 assert.equal(s.calls.at(-1).url,'/api/chat');assert.equal('X-App-Password' in s.calls.at(-1).headers,false);
 assert.equal(get('feedbackBadge').textContent,'Looks good');assert.equal(get('correctedSentence').textContent,'Hallo');
 run("showFeedback('Ich gehen.',{status:'corrected',corrected:'Ich gehe.',explanation:'Match the verb to ich.',changes:[{before:'gehen',after:'gehe',reason:'First person.'}]})");
 assert.equal(get('changes').children.length,1);assert.equal(get('feedbackBadge').textContent,'Review');

 const mixed=setup();mixed.get('inputMode').value='mixed';mixed.context.autoEndSpeech=true;
 await mixed.get('conversationToggle').onclick();
 assert.equal(mixed.run('rec.engine'),'server','mixed language must bypass German-only native recognition');
 for(let i=0;i<4;i++){
   mixed.audioNode.onaudioprocess({inputBuffer:{getChannelData:()=>new Float32Array(16000).fill(.1)}});
   await mixed.run('finishVoiceTurn()');
   assert.equal(mixed.run('!!rec'),true,'mixed audio must return to listening');
 }
 assert.ok(mixed.calls.filter(c=>c.url==='/api/chat').every(c=>JSON.parse(c.body).audio));
 mixed.run('rec.lastFrame=Date.now()-10000');await mixed.run('checkCapture(rec)');
 assert.equal(mixed.run('!!rec'),true,'stalled audio capture must reconnect');
 assert.equal(mixed.permissionCalls(),2);
 await mixed.get('conversationToggle').onclick();
 console.log('PASS: mixed-language audio cycles and stalled microphone recovery');
 const hands=setup();hands.context.autoEndSpeech=true;
 await hands.get('conversationToggle').onclick();
 assert.equal(hands.run('conversation'),true);assert.equal(hands.run('rec.automatic'),true);
 hands.recognition().onresult({results:[[{transcript:'Ich lerne Deutsch.'}]]});
 await hands.run('finishVoiceTurn()');
 assert.equal(hands.calls.filter(c=>c.url==='/api/chat').length,1);
 assert.equal(JSON.parse(hands.calls.find(c=>c.url==='/api/chat').body).text,'Ich lerne Deutsch.');
 assert.equal(hands.spoken[0].lang,'de-DE');
 assert.equal(hands.run('!!rec'),true,'listening resumes after reply ends');

 for(const sentence of ['Heute arbeite ich.','Danach gehe ich spazieren.','Wie ist das Wetter?']){
   assert.equal(hands.track.enabled,true,'microphone re-enabled for each new turn');
   hands.recognition().onresult({results:[[{transcript:sentence}]]});
   await hands.run('finishVoiceTurn()');
 }
 assert.equal(hands.calls.filter(c=>c.url==='/api/chat').length,4,'four turns from a single click');
 assert.equal(hands.permissionCalls(),1,'microphone must not be reopened after every reply');
 assert.equal(hands.stopped(),0,'session retains the microphone while cycling');
 await hands.get('conversationToggle').onclick();
 assert.ok(hands.stopped()>0,'ending session releases microphone');
 assert.equal(hands.run('conversation'),false);assert.equal(hands.run('rec'),null);
 assert.equal(hands.get('conversationToggle').attributes['aria-pressed'],'false');
 const waiting=setup();await waiting.get('conversationToggle').onclick();
 waiting.recognition().onresult({results:[[{transcript:'Hallo'}]]});
 const turn=waiting.run('finishVoiceTurn()');
 for(let i=0;i<15;i++)await Promise.resolve();
 assert.equal(waiting.run('rec'),null,'capture must be disconnected during reply playback');
 assert.equal(waiting.track.enabled,false,'microphone must be muted while the app speaks');
 await waiting.get('conversationToggle').onclick();await turn;
 assert.equal(waiting.run('rec'),null,'ending playback must never restart recording');
 assert.equal(waiting.run('conversation'),false);

 const vad=setup();vad.context.autoEndSpeech=true;await vad.get('conversationToggle').onclick();
 const feed=chunk=>vad.audioNode.onaudioprocess({inputBuffer:{getChannelData:()=>chunk}});
 feed(new Float32Array(16000));
 assert.equal(vad.calls.length,0,'silence alone must never submit');
 vad.recognition().onresult({results:[[{transcript:'Guten Morgen'}]]});
 feed(new Float32Array(8000).fill(.1));feed(new Float32Array(16000));feed(new Float32Array(16000));
 for(let i=0;i<30;i++)await Promise.resolve();
 assert.equal(vad.calls.filter(c=>c.url==='/api/chat').length,1,'speech followed by silence submits exactly once');
 await vad.run('endConversation()');

 const quiet=setup();await quiet.get('conversationToggle').onclick();
 for(let i=0;i<35;i++)quiet.audioNode.onaudioprocess({inputBuffer:{getChannelData:()=>new Float32Array(16000)}});
 assert.equal(quiet.run('conversation'),true,'thinking quietly must not end the session');
 assert.equal(quiet.calls.length,0,'silence must not generate API requests');
 await quiet.run('endConversation()');
 const noGerman=setup();noGerman.context.window.speechSynthesis.getVoices=()=>[{lang:'en-US',name:'English'}];
 noGerman.run('refreshVoices()');
 noGerman.context.fetch=async()=>({ok:false,json:async()=>({error:'German audio unavailable'})});
 await noGerman.run("speak('Guten Morgen')");
 assert.equal(noGerman.spoken.length,0);
 assert.match(noGerman.get('status').textContent,/German audio unavailable/);

 const store=new Map(),first=setup(true,store);
 await first.run("send({text:'Ich arbeite heute in Berlin.'})");
 assert.equal(store.size,1,'successful turn is saved');
 const reopened=setup(true,store);
 assert.equal(reopened.run('history.length'),2,'reload restores conversation');
 assert.equal(reopened.run('history[0].text'),'Ich arbeite heute in Berlin.');
 assert.equal(reopened.run('conversation'),false,'restore must never activate microphone');
 await reopened.run("send({text:'Morgen habe ich frei.'})");
 assert.equal(JSON.parse(reopened.calls.at(-1).body).history[0].text,'Ich arbeite heute in Berlin.','restored context goes to model');
 reopened.get('reset').onclick();
 assert.equal(reopened.run('history.length'),0);
 assert.equal(reopened.run('savedChats.length'),1,'new conversation preserves previous chat');
 reopened.get('savedChats').value=reopened.run('savedChats[0].id');reopened.get('savedChats').onchange();
 assert.equal(reopened.run('history.length'),4);
 const audioFailure=setup();await audioFailure.get('conversationToggle').onclick();
 audioFailure.run('speak=async()=>false');
 audioFailure.recognition().onresult({results:[[{transcript:'Guten Tag'}]]});
 await audioFailure.run('finishVoiceTurn()');
 assert.equal(audioFailure.run('conversation'),true,'audio failure must not end voice session');
 assert.equal(audioFailure.run('!!rec'),true,'listening resumes after failed playback');
 assert.equal(audioFailure.get('voiceNotice').hidden,false);
 await audioFailure.run('endConversation()');
 const requestFailure=setup();await requestFailure.get('conversationToggle').onclick();
 requestFailure.context.fetch=async()=>({ok:false,status:400,json:async()=>({error:'Please repeat'})});
 requestFailure.recognition().onresult({results:[[{transcript:'Hallo'}]]});
 await requestFailure.run('finishVoiceTurn()');
 assert.equal(requestFailure.run('conversation'),true,'failed turn keeps session on');
 assert.equal(requestFailure.run('!!rec'),true);
 await requestFailure.run('endConversation()');
 const corrupted=setup(true,new Map([['sprich.conversations.v1','broken JSON']]));
 assert.equal(corrupted.run('history.length'),0,'corrupted storage must not break chat');
 console.log('PASS: restore history and feedback, saved context, archived chats, playback/request failure recovery');

 console.log('PASS: continuous turn cycle, microphone off during playback, stop without restart, no English voice fallback');

 console.log('PASS: word clicks/cache/pronunciation, native interim text, automatic server fallback, snapshot replacement, final transcription, cancellation, unsupported browsers, sentence feedback');
})().catch(e=>{console.error(e);process.exitCode=1;});

