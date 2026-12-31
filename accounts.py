"""Optional Supabase account storage. No service-role key; RLS always applies."""
import json, os, re, time, threading
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError
from flask import Blueprint, request, jsonify, g

accounts = Blueprint('accounts', __name__)
_auth_lock = threading.Lock()
_auth_calls = []
_verify_calls = []
COOKIE_ACCESS = 'sprich_access'
COOKIE_REFRESH = 'sprich_refresh'

def enabled():
    return bool(re.fullmatch(r'https://[a-z0-9-]+\.supabase\.co', os.environ.get('SUPABASE_URL', ''))
                and os.environ.get('SUPABASE_ANON_KEY'))

def provider(path, method='GET', data=None, token=None, prefer=None):
    headers = {'apikey':os.environ['SUPABASE_ANON_KEY'], 'Content-Type':'application/json'}
    if token: headers['Authorization'] = 'Bearer '+token
    if prefer: headers['Prefer'] = prefer
    req = Request(os.environ['SUPABASE_URL']+path, method=method,
                  data=json.dumps(data).encode() if data is not None else None, headers=headers)
    with urlopen(req, timeout=15) as response:
        raw=response.read()
        return json.loads(raw) if raw else {}

def apply_session(data):
    if not isinstance(data, dict) or not data.get('access_token') or not data.get('refresh_token'):
        raise ValueError('Missing session')
    g.account_tokens=data
    return data['access_token']

def identity():
    token=request.cookies.get(COOKIE_ACCESS)
    if token:
        try:
            user=provider('/auth/v1/user', token=token)
            if user.get('id'): return user, token
        except HTTPError as e:
            if e.code not in (401,403): raise
    refresh=request.cookies.get(COOKIE_REFRESH)
    if refresh:
        try:
            session=provider('/auth/v1/token?grant_type=refresh_token','POST',{'refresh_token':refresh})
            token=apply_session(session)
            user=provider('/auth/v1/user',token=token)
            if user.get('id'): return user,token
        except HTTPError as e:
            if e.code not in (400,401,403): raise
            g.clear_account=True
    return None,None

@accounts.before_request
def guard():
    if not request.path.startswith('/api/account'): return
    if request.method != 'GET':
        origin=request.headers.get('Origin')
        if (request.headers.get('X-Sprich-Request')!='1'
                or (origin and origin.rstrip('/')!=request.host_url.rstrip('/'))
                or request.headers.get('Sec-Fetch-Site')=='cross-site'):
            return jsonify(error='Please use the account controls on this site.'),403
    if not enabled() and request.path!='/api/account':
        return jsonify(error='Account storage has not been connected yet.'),503

@accounts.after_app_request
def cookies(response):
    if getattr(g,'clear_account',False):
        for name in (COOKIE_ACCESS,COOKIE_REFRESH):
            response.delete_cookie(name,path='/api',secure=True,httponly=True,samesite='Lax')
    elif getattr(g,'account_tokens',None):
        data=g.account_tokens
        response.set_cookie(COOKIE_ACCESS,data['access_token'],max_age=min(int(data.get('expires_in',3600)),3600),
                            secure=True,httponly=True,samesite='Lax',path='/api')
        response.set_cookie(COOKIE_REFRESH,data['refresh_token'],max_age=90*86400,
                            secure=True,httponly=True,samesite='Lax',path='/api')
    return response

@accounts.errorhandler(HTTPError)
def upstream_http(error):
    if error.code in (400,401,403,422):
        return jsonify(error='The code is invalid or expired. Request a new code and try again.'),400
    if error.code==429:
        return jsonify(error='Too many account attempts. Please wait a minute.'),429
    return jsonify(error='Account storage is temporarily unavailable. Your local copy is kept.'),503

@accounts.errorhandler(URLError)
@accounts.errorhandler(TimeoutError)
def unavailable(error):
    return jsonify(error='Account storage is temporarily unavailable. Your local copy is kept.'),503

@accounts.get('/api/account')
def account():
    if not enabled(): return jsonify(enabled=False,user=None)
    user,_=identity()
    return jsonify(enabled=True,user={'id':user['id'],'email':user.get('email','')} if user else None)

@accounts.post('/api/account/code')
def code():
    data=request.get_json(silent=True)
    if not isinstance(data,dict):return jsonify(error='Invalid account request.'),400
    email=data.get('email','')
    if not isinstance(email,str) or len(email)>254 or not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+',email):
        return jsonify(error='Enter a valid email address.'),400
    with _auth_lock:
        now=time.monotonic()
        _auth_calls[:]=[t for t in _auth_calls if now-t<60]
        if len(_auth_calls)>=10:return jsonify(error='Please wait a minute before requesting another code.'),429
        _auth_calls.append(now)
    provider('/auth/v1/otp','POST',{'email':email.strip().lower(),'create_user':True})
    return jsonify(message='Check your email for your sign-in code.')

@accounts.post('/api/account/verify')
def verify():
    data=request.get_json(silent=True)
    if not isinstance(data,dict):return jsonify(error='Invalid account request.'),400
    email,token=data.get('email',''),data.get('code','')
    if not isinstance(email,str) or len(email)>254 or not isinstance(token,str) or not re.fullmatch(r'\d{6,8}',token):
        return jsonify(error='Enter the email and code from your sign-in email.'),400
    with _auth_lock:
        now=time.monotonic()
        _verify_calls[:]=[t for t in _verify_calls if now-t<60]
        if len(_verify_calls)>=20:return jsonify(error='Too many verification attempts. Please wait a minute.'),429
        _verify_calls.append(now)
    session=provider('/auth/v1/verify','POST',{'email':email.lower().strip(),'token':token,'type':'email'})
    access=apply_session(session)
    user=provider('/auth/v1/user',token=access)
    return jsonify(user={'id':user['id'],'email':user.get('email','')})

@accounts.post('/api/account/logout')
def logout():
    user,token=identity()
    if user:
        try:provider('/auth/v1/logout?scope=local','POST',token=token)
        except HTTPError as e:
            if e.code not in (401,403):raise
    g.clear_account=True
    return jsonify(ok=True)

def valid_state(data):
    if not isinstance(data,dict) or data.get('version')!=1 or not isinstance(data.get('chats'),list) or len(data['chats'])>20:
        return False
    if len(json.dumps(data))>2000000:return False
    if data.get('activeChatId') is not None and not isinstance(data['activeChatId'],str):return False
    for c in data['chats']:
        if not isinstance(c,dict) or not isinstance(c.get('id'),str) or len(c['id'])>100 or not isinstance(c.get('title'),str) or len(c['title'])>200:return False
        if not isinstance(c.get('messages'),list) or len(c['messages'])>200:return False
        for m in c['messages']:
            if not isinstance(m,dict) or m.get('role') not in ('user','model') or not isinstance(m.get('text'),str) or len(m['text'])>4000:return False
    return True

@accounts.route('/api/account/history',methods=['GET','PUT'])
def history():
    user,token=identity()
    if not user:return jsonify(error='Sign in to sync your conversations.'),401
    uid=user['id']
    if not re.fullmatch(r'[a-fA-F0-9-]{36}',uid):return jsonify(error='Invalid account.'),401
    path='/rest/v1/sprich_state?user_id=eq.'+uid
    if request.method=='GET':
        rows=provider(path+'&select=data,revision',token=token)
        return jsonify(rows[0] if rows else {'data':None,'revision':0})
    body=request.get_json(silent=True)
    if not isinstance(body,dict):return jsonify(error='Invalid history request.'),400
    revision,data=body.get('revision'),body.get('data')
    if type(revision) is not int or revision<0 or not valid_state(data):
        return jsonify(error='The conversation data is invalid or too large.'),400
    row={'user_id':uid,'data':data,'revision':revision+1}
    if revision==0:
        rows=provider('/rest/v1/sprich_state','POST',row,token,'resolution=ignore-duplicates,return=representation')
    else:
        rows=provider(path+'&revision=eq.'+str(revision),'PATCH',row,token,'return=representation')
    if not rows:return jsonify(error='History changed on another device. Reload to sync before editing further.'),409
    return jsonify(revision=revision+1)
