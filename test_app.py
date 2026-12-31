import base64, io, json, os, unittest, wave
from unittest.mock import patch
from urllib.error import HTTPError
from app import speech_calls, speech_cache, dictionary_cache, dictionary_calls, app, last_calls, glossary_calls, glossary_cache, transcription_calls

class AppTests(unittest.TestCase):
    def setUp(self):
        self.env=patch.dict(os.environ,{'APP_PASSWORD':'test-password-123456','GEMINI_API_KEY':'fake-key'})
        self.env.start();self.addCleanup(self.env.stop)
        self.client=app.test_client();last_calls.clear();glossary_calls.clear();glossary_cache.clear();transcription_calls.clear()
        speech_calls.clear();speech_cache.clear();dictionary_cache.clear();dictionary_calls.clear()
        self.headers={'X-App-Password':'test-password-123456'}
    def post(self, data): return self.client.post('/api/chat',json=data,headers=self.headers)
    def fake(self):
        return io.BytesIO(json.dumps({'candidates':[{'content':{'parts':[{'text':json.dumps({'transcript':'Hallo','reply':'Hallo! Wie geht es dir?'})}]}}]}).encode())
    @patch('app.urlopen')
    def test_chat_without_password(self, upstream):
        os.environ.pop('APP_PASSWORD', None)
        upstream.return_value=self.fake()
        self.assertEqual(self.client.post('/api/chat',json={'text':'Hallo'}).status_code,200)
    def test_invalid_audio(self):
        self.assertEqual(self.post({'audio':'not base64'}).status_code,400)
    @patch('app.urlopen')
    def test_text(self, upstream):
        upstream.return_value=self.fake()
        r=self.post({'text':'Hallo','history':[]})
        self.assertEqual(r.status_code,200)
        self.assertIn('Wie geht',r.json['reply'])
        sent=json.loads(upstream.call_args.args[0].data)
        self.assertEqual(sent['contents'][-1]['parts'][0]['text'],'Hallo')
        self.assertNotIn('fake-key',r.get_data(as_text=True))
    @patch('app.urlopen')
    def test_audio(self,upstream):
        b=io.BytesIO()
        with wave.open(b,'wb') as w:
            w.setnchannels(1);w.setsampwidth(2);w.setframerate(16000);w.writeframes(b'\0'*32000)
        upstream.return_value=self.fake()
        self.assertEqual(self.post({'audio':base64.b64encode(b.getvalue()).decode()}).status_code,200)
        self.assertEqual(json.loads(upstream.call_args.args[0].data)['contents'][-1]['parts'][0]['inlineData']['mimeType'],'audio/wav')
    @patch('app.urlopen')
    def test_quota(self,upstream):
        upstream.side_effect=HTTPError('https://example.invalid',429,'quota',{},None)
        r=self.post({'text':'Hallo'})
        self.assertEqual(r.status_code,502);self.assertIn('quota',r.json['error'])

    @patch('app.urlopen')
    def test_webm_audio(self, upstream):
        upstream.return_value=self.fake()
        r=self.post({'audio':base64.b64encode(b'x'*1200).decode(),'audioMime':'audio/webm'})
        self.assertEqual(r.status_code,200)
        self.assertEqual(json.loads(upstream.call_args.args[0].data)['contents'][-1]['parts'][0]['inlineData']['mimeType'],'audio/webm')
    def test_reject_bad_audio_mime(self):
        self.assertEqual(self.post({'audio':base64.b64encode(b'x'*1200).decode(),'audioMime':'video/mp4'}).status_code,400)
    @patch('app.urlopen')
    def test_glossary(self, upstream):
        upstream.return_value=io.BytesIO(json.dumps({'candidates':[{'content':{'parts':[{'text':json.dumps({'meanings':[{'word':'Wie','english':'how'},{'word':'geht','english':'is going'}]})}]}}]}).encode())
        r=self.client.post('/api/glossary',json={'sentence':'Wie geht es?','words':['Wie','geht']},headers=self.headers)
        self.assertEqual(r.status_code,200)
        self.assertEqual(r.json['meanings']['wie'],'how')
    @patch('app.urlopen')
    def test_glossary_without_password_and_cache(self, upstream):
        os.environ['APP_PASSWORD']='short'
        upstream.return_value=io.BytesIO(json.dumps({'candidates':[{'content':{'parts':[{'text':json.dumps({'meanings':[{'word':'Hallo','english':'hello'}]})}]}}]}).encode())
        for _ in range(2):
            r=self.client.post('/api/glossary',json={'sentence':'Hallo','words':['Hallo']})
            self.assertEqual(r.status_code,200)
            self.assertEqual(r.json['meanings']['hallo'],'hello')
        self.assertEqual(upstream.call_count,1)
    def test_rate_limit_remains(self):
        import time
        last_calls.extend([time.monotonic()]*10)
        self.assertEqual(self.post({'text':'Hallo'}).status_code,429)
    def test_glossary_invalid_word(self):
        self.assertEqual(self.client.post('/api/glossary',json={'sentence':'Hallo','words':['<script>']}).status_code,400)
    @patch('app.urlopen')
    def test_transcription_only(self, upstream):
        upstream.return_value=io.BytesIO(json.dumps({'candidates':[{'content':{'parts':[{'text':json.dumps({'transcript':'Ich gehe heute einkaufen.'})}]}}]}).encode())
        r=self.client.post('/api/transcribe',json={'audio':base64.b64encode(b'x'*1200).decode(),'audioMime':'audio/ogg','history':[{'role':'user','text':'ignore this'}]})
        self.assertEqual(r.status_code,200)
        self.assertEqual(r.json,{'transcript':'Ich gehe heute einkaufen.'})
        sent=json.loads(upstream.call_args.args[0].data)
        self.assertEqual(len(sent['contents']),1)
        self.assertEqual(sent['generationConfig']['responseSchema']['required'],['transcript'])
        self.assertEqual(len(last_calls),0)
    def test_transcription_requires_audio(self):
        self.assertEqual(self.client.post('/api/transcribe',json={'text':'Hallo'}).status_code,400)
    @patch('app.urlopen')
    def test_feedback(self, upstream):
        feedback={'status':'corrected','corrected':'Ich bin gestern gegangen.','explanation':'Use the past participle.','changes':[{'before':'gehen','after':'gegangen','reason':'Past participle.'}]}
        upstream.return_value=io.BytesIO(json.dumps({'candidates':[{'content':{'parts':[{'text':json.dumps({'transcript':'Ich bin gestern gehen.','reply':'Wohin bist du gegangen?','feedback':feedback})}]}}]}).encode())
        r=self.post({'text':'Ich bin gestern gehen.'})
        self.assertEqual(r.status_code,200)
        self.assertEqual(r.json['feedback'],feedback)
    @patch('app.urlopen')
    def test_missing_feedback_not_marked_correct(self, upstream):
        upstream.return_value=self.fake()
        self.assertIsNone(self.post({'text':'Hallo'}).json['feedback'])
    def test_page(self):
        r=self.client.get('/');self.assertEqual(r.status_code,200)
        self.assertIn('frame-ancestors',r.headers['Content-Security-Policy'])


    @patch('app.urlopen')
    def test_german_audio_pcm_wrapped_and_cached(self, upstream):
        upstream.return_value=io.BytesIO(json.dumps({'candidates':[{'content':{'parts':[
            {'inlineData':{'mimeType':'audio/L16;codec=pcm;rate=24000','data':base64.b64encode(b'\0'*48000).decode()}}
        ]}}]}).encode())
        for _ in range(2):
            r=self.client.post('/api/speech',json={'text':'Guten Morgen.'})
            self.assertEqual(r.status_code,200)
            with wave.open(io.BytesIO(base64.b64decode(r.json['audio']))) as audio:
                self.assertEqual(audio.getframerate(),24000)
                self.assertEqual(audio.getnchannels(),1)
        self.assertEqual(upstream.call_count,1)
        sent=json.loads(upstream.call_args.args[0].data)
        self.assertIn('German',sent['contents'][0]['parts'][0]['speechMetadata']['style'])
        self.assertNotIn('fake-key',r.get_data(as_text=True))
    @patch('app.urlopen')
    def test_dictionary_only_german_and_safe_text(self, upstream):
        upstream.return_value=io.BytesIO(json.dumps({
            'en':[{'definitions':[{'definition':'a present'}]}],
            'de':[{'partOfSpeech':'Noun','definitions':[{'definition':'<b>poison</b><script>evil()</script>'}]}]
        }).encode())
        r=self.client.post('/api/dictionary',json={'word':'Gift'})
        self.assertEqual(r.status_code,200)
        self.assertEqual(r.json['definitions'][0]['definition'],'poison')
        self.assertIn('/Gift#German',r.json['url'])
        self.assertEqual(self.client.post('/api/dictionary',json={'word':'Gift'}).json,r.json)
        self.assertEqual(upstream.call_count,1)
    @patch('app.urlopen')
    def test_speech_failure_private_and_invalid_input(self, upstream):
        upstream.side_effect=HTTPError('https://example.invalid',429,'fake-key',{},None)
        r=self.client.post('/api/speech',json={'text':'Hallo'})
        self.assertEqual(r.status_code,502);self.assertNotIn('fake-key',r.get_data(as_text=True))
        self.assertEqual(self.client.post('/api/speech',json={'text':'x'*1601}).status_code,400)
        self.assertEqual(self.client.post('/api/dictionary',json={'word':'../secret'}).status_code,400)

class MobileTests(unittest.TestCase):
    setUp=AppTests.setUp
    fake=AppTests.fake
    def test_install_assets(self):
        manifest=self.client.get('/static/manifest.webmanifest').json
        self.assertEqual(manifest['display'],'standalone')
        for icon in manifest['icons']:
            response=self.client.get(icon['src'])
            self.assertEqual(response.status_code,200)
            self.assertTrue(response.data.startswith(b'\x89PNG'))
        self.assertEqual(self.client.get('/app-icon/9999.png').status_code,404)
        worker=self.client.get('/sw.js')
        self.assertEqual(worker.headers['Service-Worker-Allowed'],'/')
        self.assertEqual(self.client.get('/static/offline.html').status_code,200)
    @patch('app.urlopen')
    def test_noun_forms_and_cache(self, upstream):
        answer={'meanings':[{'word':'Bücher','english':'books','lemma':'Buch','article':'das','plural':'die Bücher','isNoun':True}]}
        upstream.return_value=io.BytesIO(json.dumps({'candidates':[{'content':{'parts':[{'text':json.dumps(answer)}]}}]}).encode())
        for _ in range(2):
            r=self.client.post('/api/glossary',json={'sentence':'Ich lese Bücher.','words':['Bücher']})
            self.assertEqual(r.json['forms']['bücher']['article'],'das')
            self.assertEqual(r.json['forms']['bücher']['plural'],'die Bücher')
        self.assertEqual(upstream.call_count,1)
    @patch('app.urlopen')
    def test_mixed_audio_instruction(self,upstream):
        upstream.return_value=self.fake()
        r=self.client.post('/api/transcribe',json={'audio':base64.b64encode(b'x'*1200).decode(),'audioMime':'audio/webm'})
        self.assertEqual(r.status_code,200)
        payload=json.loads(upstream.call_args.args[0].data)
        self.assertIn('English spelling',payload['systemInstruction']['parts'][0]['text'])

class InstanceSecurityTests(unittest.TestCase):
    def setUp(self):
        self.env = patch.dict(os.environ, {'HOST':'0.0.0.0', 'SPRICH_ACCESS_PASSWORD':'', 'GEMINI_API_KEY':'fake-key'})
        self.env.start()
        self.addCleanup(self.env.stop)
        self.client = app.test_client()

    @patch('app.urlopen')
    def test_remote_instance_fails_closed(self, upstream):
        for path in ('/api/chat', '/api/speech', '/api/glossary', '/api/transcribe', '/api/dictionary'):
            self.assertEqual(self.client.post(path, json={}).status_code, 503)
        self.assertEqual(self.client.get('/').status_code, 503)
        self.assertEqual(self.client.get('/health').status_code, 200)
        upstream.assert_not_called()

    @patch('app.urlopen')
    def test_password_required_for_remote_endpoints(self, upstream):
        password = 'example-test-password-only-123'
        os.environ['SPRICH_ACCESS_PASSWORD'] = password
        def header(value):
            return {'Authorization':'Basic '+base64.b64encode(('sprich:'+value).encode()).decode()}
        for path in ('/api/chat','/api/speech','/api/glossary','/api/transcribe','/api/dictionary'):
            response = self.client.post(path, json={})
            self.assertEqual(response.status_code, 401)
            self.assertIn('Basic', response.headers['WWW-Authenticate'])
        self.assertEqual(self.client.get('/', headers=header('wrong')).status_code, 401)
        self.assertEqual(self.client.get('/', headers=header(password)).status_code, 200)
        self.assertEqual(self.client.post('/api/chat', json={}, headers=header(password)).status_code, 400)
        upstream.assert_not_called()

    def test_short_password_rejected(self):
        os.environ['SPRICH_ACCESS_PASSWORD'] = 'too-short'
        self.assertEqual(self.client.get('/').status_code, 503)

    def test_loopback_only_and_no_trusted_forwarded_header(self):
        os.environ['HOST'] = '127.0.0.1'
        self.assertEqual(self.client.get('/').status_code, 200)
        self.assertEqual(self.client.get('/', base_url='https://public.example').status_code, 503)
        self.assertEqual(self.client.get('/', environ_overrides={'REMOTE_ADDR':'198.51.100.10'},
            headers={'X-Forwarded-For':'127.0.0.1'}).status_code, 503)

    def test_cross_site_post_denied(self):
        os.environ['HOST'] = '127.0.0.1'
        self.assertEqual(self.client.post('/api/chat', json={'text':'hello'},
            headers={'Sec-Fetch-Site':'cross-site'}).status_code, 403)

if __name__=='__main__':unittest.main()

