import io,json,os,unittest
from unittest.mock import patch
from urllib.error import HTTPError
from app import app
from accounts import _auth_calls, _verify_calls
UID='11111111-1111-1111-1111-111111111111'
class AccountTests(unittest.TestCase):
    def setUp(self):
        self.env=patch.dict(os.environ,{'SUPABASE_URL':'https://example.supabase.co','SUPABASE_ANON_KEY':'public-test-key'})
        self.env.start();self.addCleanup(self.env.stop)
        self.client=app.test_client();_auth_calls.clear();_verify_calls.clear()
        self.headers={'X-Sprich-Request':'1'}
    def post(self,path,data):
        return self.client.post('/api/account'+path,json=data,headers=self.headers)
    @patch('accounts.provider')
    def test_no_auth_no_history(self,provider):
        self.assertEqual(self.client.get('/api/account/history').status_code,401)
        provider.assert_not_called()
    def test_cross_site_rejected(self):
        r=self.client.post('/api/account/code',json={'email':'a@example.com'},headers={'X-Sprich-Request':'1','Origin':'https://evil.invalid'})
        self.assertEqual(r.status_code,403)
        self.assertEqual(self.client.post('/api/account/code',json={'email':'a@example.com'}).status_code,403)
    @patch('accounts.provider')
    def test_verified_session_secure_cookies(self,provider):
        provider.side_effect=[{'access_token':'test-access','refresh_token':'test-refresh','expires_in':3600},{'id':UID,'email':'a@example.com'}]
        r=self.post('/verify',{'email':'a@example.com','code':'123456'})
        self.assertEqual(r.status_code,200)
        cookies=' '.join(r.headers.getlist('Set-Cookie'))
        self.assertIn('Secure',cookies);self.assertIn('HttpOnly',cookies);self.assertIn('SameSite=Lax',cookies)
        self.assertNotIn('test-refresh',r.get_data(as_text=True))
    @patch('accounts.provider')
    def test_refresh_session_after_expiry(self,provider):
        self.client.set_cookie('sprich_refresh','refresh-value',path='/api')
        provider.side_effect=[{'access_token':'renewed','refresh_token':'rotated'},{'id':UID,'email':'a@example.com'}]
        r=self.client.get('/api/account')
        self.assertEqual(r.json['user']['id'],UID)
        self.assertIn('rotated',' '.join(r.headers.getlist('Set-Cookie')))
    @patch('accounts.identity',return_value=({'id':UID},'user-token'))
    @patch('accounts.provider')
    def test_history_scoped_and_conflict(self,provider,identity):
        provider.return_value=[]
        r=self.client.put('/api/account/history',json={'revision':2,'data':{'version':1,'activeChatId':None,'chats':[]}},headers=self.headers)
        self.assertEqual(r.status_code,409)
        path,method,row,token,prefer=provider.call_args.args
        self.assertIn('user_id=eq.'+UID,path);self.assertIn('revision=eq.2',path)
        self.assertEqual(row['user_id'],UID);self.assertEqual(token,'user-token')
    @patch('accounts.identity',return_value=({'id':UID},'user-token'))
    @patch('accounts.provider')
    def test_history_success_and_validation(self,provider,identity):
        provider.return_value=[{'revision':1}]
        r=self.client.put('/api/account/history',json={'revision':0,'data':{'version':1,'activeChatId':None,'chats':[]}},headers=self.headers)
        self.assertEqual(r.status_code,200)
        r=self.client.put('/api/account/history',json={'revision':0,'data':{'version':1,'chats':[{'id':'x','title':'bad','messages':[{'role':'system','text':'attack'}]}]}},headers=self.headers)
        self.assertEqual(r.status_code,400)
    @patch('accounts.provider')
    def test_signout_clears_session(self,provider):
        r=self.post('/logout',{})
        self.assertEqual(r.status_code,200)
        self.assertIn('Max-Age=0',' '.join(r.headers.getlist('Set-Cookie')))
    def test_unconfigured_is_explicit(self):
        with patch.dict(os.environ,{'SUPABASE_URL':''}):
            self.assertEqual(self.client.get('/api/account').json,{'enabled':False,'user':None})
            self.assertEqual(self.post('/code',{'email':'a@example.com'}).status_code,503)
    @patch('accounts.provider')
    def test_verification_rate_limit(self,provider):
        import time
        _verify_calls.extend([time.monotonic()]*20)
        response=self.post('/verify',{'email':'a@example.com','code':'123456'})
        self.assertEqual(response.status_code,429)
        provider.assert_not_called()

if __name__=='__main__':unittest.main()
