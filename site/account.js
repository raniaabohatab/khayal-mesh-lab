/* Accounts: sign up, sign in (password or passkey) and saved designs.
   Talks to Amazon Cognito for sign-in and to the designs API for everything saved. The screens are at the bottom. */
const Account = (() => {
  const C = window.KHAYAL_ACCOUNTS || {}, KEY = 'khayal-account', subs = new Set();
  let user = null; try { user = JSON.parse(localStorage.getItem(KEY)); } catch (e) {}
  const store = u => { user = u; try { u ? localStorage.setItem(KEY, JSON.stringify(u)) : localStorage.removeItem(KEY); } catch (e) {} subs.forEach(f => f(user)); };
  window.addEventListener('storage', e => { if (e.key === KEY) { try { user = JSON.parse(e.newValue); } catch (x) { user = null; } subs.forEach(f => f(user)); } }); // another tab signed in or out

  const SAY = {
    UsernameExistsException: 'This email already has an account. Sign in instead.',
    NotAuthorizedException: 'That email and password don’t match.',
    UserNotFoundException: 'That email and password don’t match.',
    CodeMismatchException: 'That code isn’t right. Check the newest email.',
    ExpiredCodeException: 'That code has expired. Ask for a new one.',
    InvalidPasswordException: 'Use at least 10 characters for your password.',
    LimitExceededException: 'Too many tries. Wait a few minutes and try again.',
    TooManyRequestsException: 'Too many tries. Wait a few minutes and try again.',
    TooManyFailedAttemptsException: 'Too many tries. Wait a few minutes and try again.',
    CodeDeliveryFailureException: 'The email could not be sent. Check the address.',
  };
  const fail = (text, code) => Object.assign(new Error(text), { code });
  async function cognito(action, body) {
    let r; try {
      r = await fetch(`https://cognito-idp.${C.region}.amazonaws.com/`, { method: 'POST', body: JSON.stringify(body),
        headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': 'AWSCognitoIdentityProviderService.' + action } });
    } catch (e) { throw fail('No connection. Try again in a moment.', 'Offline'); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { const code = String(d.__type || '').split('#').pop(); throw fail(SAY[code] || 'Something went wrong. Try again.', code); }
    return d;
  }
  const keep = (email, a) => store({ email, access: a.AccessToken, refresh: a.RefreshToken || (user && user.refresh), until: Date.now() + a.ExpiresIn * 1000 });

  let renewing = null;
  async function token() { // a working access token, renewed when it is about to run out
    if (!user) throw fail('Sign in first.', 'SignedOut');
    if (user.until - Date.now() > 60000) return user.access;
    renewing = renewing || cognito('InitiateAuth', { ClientId: C.client, AuthFlow: 'REFRESH_TOKEN_AUTH', AuthParameters: { REFRESH_TOKEN: user.refresh } })
      .then(d => user && keep(user.email, d.AuthenticationResult))
      .catch(e => { if (e.code === 'NotAuthorizedException') { store(null); throw fail('You were signed out. Sign in again.', 'SignedOut'); } throw e; })
      .finally(() => { renewing = null; });
    await renewing;
    if (!user) throw fail('Sign in first.', 'SignedOut');
    return user.access;
  }
  async function api(method, path, body) {
    const access = await token();
    let r; try { r = await fetch(C.api + path, { method, headers: { authorization: 'Bearer ' + access, ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body) }); }
    catch (e) { throw fail('No connection. Try again in a moment.', 'Offline'); }
    const d = await r.json().catch(() => ({}));
    if (r.status === 401) { store(null); throw fail('You were signed out. Sign in again.', 'SignedOut'); }
    if (!r.ok) throw fail(d.error || 'Something went wrong. Try again.', 'Api');
    return d;
  }

  const P = window.PublicKeyCredential;
  const passkeys = !!(P && P.parseCreationOptionsFromJSON && P.parseRequestOptionsFromJSON && ('.' + location.hostname).endsWith('.' + C.domain));
  const device = async work => { try { return await work(); } catch (e) {
    throw e.name === 'InvalidStateError' ? fail('This device already has a passkey for your account.', 'HasPasskey') : fail('The passkey was cancelled or not found.', 'NoPasskey'); } };

  return {
    on: !!(C.client && C.api), passkeys, subs, get user() { return user; },
    signUp: (email, password) => cognito('SignUp', { ClientId: C.client, Username: email, Password: password, UserAttributes: [{ Name: 'email', Value: email }] }),
    confirm: (email, code) => cognito('ConfirmSignUp', { ClientId: C.client, Username: email, ConfirmationCode: code }),
    resend: email => cognito('ResendConfirmationCode', { ClientId: C.client, Username: email }),
    forgot: email => cognito('ForgotPassword', { ClientId: C.client, Username: email }),
    reset: (email, code, password) => cognito('ConfirmForgotPassword', { ClientId: C.client, Username: email, ConfirmationCode: code, Password: password }),
    async signIn(email, password) {
      const d = await cognito('InitiateAuth', { ClientId: C.client, AuthFlow: 'USER_AUTH', AuthParameters: { USERNAME: email, PREFERRED_CHALLENGE: 'PASSWORD', PASSWORD: password } });
      if (!d.AuthenticationResult) throw fail('Something went wrong. Try again.', d.ChallengeName);
      keep(email, d.AuthenticationResult);
    },
    async signInWithPasskey(email) {
      const none = () => fail('There is no passkey for this email yet. Use your password, then add one.', 'NoPasskey');
      const d = await cognito('InitiateAuth', { ClientId: C.client, AuthFlow: 'USER_AUTH', AuthParameters: { USERNAME: email, PREFERRED_CHALLENGE: 'WEB_AUTHN' } })
        .catch(e => { throw /NotAuthorized|InvalidParameter|UserNotFound/.test(e.code) ? none() : e; });
      if (d.ChallengeName !== 'WEB_AUTHN') throw none();
      const ask = JSON.parse(d.ChallengeParameters.CREDENTIAL_REQUEST_OPTIONS);
      const answer = await device(() => navigator.credentials.get({ publicKey: P.parseRequestOptionsFromJSON(ask) }));
      const done = await cognito('RespondToAuthChallenge', { ClientId: C.client, ChallengeName: 'WEB_AUTHN', Session: d.Session, ChallengeResponses: { USERNAME: email, CREDENTIAL: JSON.stringify(answer.toJSON()) } });
      keep(email, done.AuthenticationResult);
    },
    async addPasskey() {
      const { CredentialCreationOptions: ask } = await cognito('StartWebAuthnRegistration', { AccessToken: await token() });
      const made = await device(() => navigator.credentials.create({ publicKey: P.parseCreationOptionsFromJSON(ask) }));
      await cognito('CompleteWebAuthnRegistration', { AccessToken: await token(), Credential: made.toJSON() });
    },
    listPasskeys: async () => (await cognito('ListWebAuthnCredentials', { AccessToken: await token() })).Credentials || [],
    removePasskey: async id => cognito('DeleteWebAuthnCredential', { AccessToken: await token(), CredentialId: id }),
    signOut() { const r = user && user.refresh; store(null); if (r) cognito('RevokeToken', { ClientId: C.client, Token: r }).catch(() => {}); },
    async deleteAccount() { await api('DELETE', '/designs'); await cognito('DeleteUser', { AccessToken: await token() }); store(null); },
    designs: async () => (await api('GET', '/designs')).designs,
    save: (id, design) => api('PUT', '/designs/' + id, design),
    remove: id => api('DELETE', '/designs/' + id),
  };
})();

/* ---------- screens ---------- */
let openAccount = () => {}, say = () => {}; // set by AccountHost: open the pop-up, or show a short message
function useAccount() { const [u, s] = React.useState(Account.user); React.useEffect(() => { Account.subs.add(s); return () => Account.subs.delete(s); }, []); return u; }

function AccountBtn({ go, className = '' }) {
  const u = useAccount(); if (!Account.on) return null;
  return h('span', { className: 'acc ' + className }, u && h('button', { type: 'button', className: 'acc-btn', onClick: () => go('designs') }, 'my designs'),
    h('button', { type: 'button', className: 'acc-btn' + (u ? '' : ' acc-in'), onClick: () => openAccount(u ? 'me' : 'in') }, u ? 'account' : 'sign in'));
}

function AccountHost() {
  const [open, setOpen] = React.useState(null), [msg, setMsg] = React.useState(null);
  openAccount = (view, then) => setOpen({ view, then });
  say = text => setMsg({ text });
  React.useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(null), 5000); return () => clearTimeout(t); }, [msg]);
  return h(React.Fragment, null, open && h(AccountPop, { ...open, onClose: () => setOpen(null) }),
    h('div', { className: 'acc-say', role: 'status' }, msg && h('p', null, msg.text)));
}

const EMAIL_KEY = 'khayal-email';
function AccountPop({ view: first, then, onClose }) {
  const [view, setView] = React.useState(first), [email, setEmail] = React.useState(() => { try { return localStorage.getItem(EMAIL_KEY) || ''; } catch (e) { return ''; } });
  const [password, setPassword] = React.useState(''), [code, setCode] = React.useState(''), [error, setError] = React.useState(null), [note, setNote] = React.useState(null), [busy, setBusy] = React.useState(false);
  const mail = email.trim().toLowerCase();
  const show = v => { setView(v); setError(null); setNote(null); setCode(''); };
  const run = async work => { if (busy) return; setBusy(true); setError(null); setNote(null); try { await work(); } catch (e) { setError(e.message); } setBusy(false); };
  const finish = () => { onClose(); then && then(); };
  const signedIn = async withPasskey => {
    try { localStorage.setItem(EMAIL_KEY, mail); } catch (e) {}
    if (withPasskey || !Account.passkeys) return finish();
    const has = await Account.listPasskeys().catch(() => [1]);
    has.length ? finish() : show('passkey');
  };
  const signIn = async () => {
    try { await Account.signIn(mail, password); } catch (e) {
      if (e.code !== 'UserNotConfirmedException') throw e;
      await Account.resend(mail); return show('code'); // they never typed the code from the first email
    }
    await signedIn();
  };
  const field = (label, props) => h('label', { className: 'acc-f' }, h('span', null, label), h('input', { dir: 'ltr', required: true, ...props, onChange: e => props.set(e.target.value), set: undefined }));
  const Email = () => field('email', { type: 'email', value: email, set: setEmail, autoComplete: 'username', autoFocus: !email, maxLength: 128 });
  const Pass = isNew => field(isNew ? 'new password' : 'password', { type: 'password', value: password, set: setPassword, autoComplete: isNew ? 'new-password' : 'current-password', minLength: isNew ? 10 : undefined, maxLength: 256, autoFocus: !!email && !isNew });
  const Code = () => field('code', { type: 'text', value: code, set: v => setCode(v.replace(/\D/g, '').slice(0, 6)), inputMode: 'numeric', autoComplete: 'one-time-code', pattern: '\\d{6}', autoFocus: true, className: 'acc-code' });
  const go = label => h('button', { type: 'submit', className: 'acc-go', disabled: busy }, busy ? 'one moment…' : label);
  const link = (label, f) => h('button', { type: 'button', className: 'lnk', disabled: busy, onClick: f }, label);
  const form = (title, submit, ...kids) => h(Pop, { title, onClose }, h('form', { className: 'acc-form', onSubmit: e => { e.preventDefault(); run(submit); } }, ...kids,
    note && h('p', { className: 'hint', role: 'status' }, note), error && h('p', { className: 'hint bad', role: 'alert' }, error)));
  const sent = h('p', { className: 'hint' }, h('span', null, 'We sent a 6-digit code to'), ' ', h('b', { dir: 'ltr', 'data-notr': '' }, mail));

  if (view === 'up') return form('Create an account', async () => { await Account.signUp(mail, password); show('code'); },
    h('p', { className: 'hint' }, 'Save your designs and open them on any device.'), Email(), Pass(true), h('p', { className: 'hint' }, 'At least 10 characters. Your email is only used for your account.'),
    go('create account'), h('p', { className: 'acc-alt' }, h('span', null, 'Already have an account?'), ' ', link('sign in', () => show('in'))));
  if (view === 'code') return form('Check your email', async () => { await Account.confirm(mail, code); if (!password) return show('in'); await Account.signIn(mail, password); await signedIn(); },
    sent, Code(), go('confirm'), link('send a new code', () => run(async () => { await Account.resend(mail); setNote('A new code is on its way.'); })));
  if (view === 'forgot') return form('Reset your password', async () => { await Account.forgot(mail); setPassword(''); show('reset'); },
    h('p', { className: 'hint' }, 'We will email you a code.'), Email(), go('send the code'), link('back to sign in', () => show('in')));
  if (view === 'reset') return form('Choose a new password', async () => { await Account.reset(mail, code, password); await Account.signIn(mail, password); await signedIn(); },
    sent, Code(), Pass(true), go('save password'));
  if (view === 'passkey') return h(Pop, { title: 'Skip the password next time', onClose: finish }, h('div', { className: 'acc-form' },
    h('p', { className: 'hint' }, 'Sign in with your fingerprint, face or device PIN. It stays on your device.'),
    h('button', { type: 'button', className: 'acc-go', disabled: busy, onClick: () => run(async () => { await Account.addPasskey(); finish(); say('Passkey added.'); }) }, busy ? 'one moment…' : 'add a passkey'),
    link('not now', finish), error && h('p', { className: 'hint bad', role: 'alert' }, error)));
  if (view === 'me') return h(AccountMe, { onClose, run, busy, error });
  return form('Sign in', signIn,
    then && h('p', { className: 'hint' }, 'Sign in to save this design. Nothing you made will be lost.'), Email(), Pass(false), go('sign in'),
    Account.passkeys && h('button', { type: 'button', className: 'acc-go acc-pk', disabled: busy, onClick: () => { if (!/.@./.test(mail)) return setError('Type your email first.'); run(async () => { await Account.signInWithPasskey(mail); await signedIn(true); }); } }, 'use a passkey'),
    h('p', { className: 'acc-alt' }, link('create an account', () => show('up')), link('forgot password?', () => show('forgot'))));
}

function AccountMe({ onClose, run, busy, error }) {
  const u = useAccount(), [keys, setKeys] = React.useState(null), [sure, setSure] = React.useState(false);
  const load = () => Account.passkeys && Account.listPasskeys().then(setKeys).catch(() => {});
  React.useEffect(() => { load(); }, []);
  if (!u) return null;
  return h(Pop, { title: 'Account', onClose }, h('div', { className: 'acc-form' },
    h('p', { className: 'acc-mail', dir: 'ltr', 'data-notr': '' }, u.email),
    keys && keys.length > 0 && h('div', { className: 'acc-keys' }, h('h3', null, 'passkeys'), keys.map(k => h('p', { key: k.CredentialId }, h('span', { 'data-notr': '' }, k.FriendlyCredentialName || new Date(k.CreatedAt * 1000).toLocaleDateString()),
      h('button', { type: 'button', className: 'lnk', disabled: busy, onClick: () => run(async () => { await Account.removePasskey(k.CredentialId); await load(); }) }, 'remove')))),
    keys && h('button', { type: 'button', className: 'acc-go acc-pk', disabled: busy, onClick: () => run(async () => { await Account.addPasskey(); await load(); }) }, 'add a passkey'),
    h('button', { type: 'button', className: 'acc-go', onClick: () => { Account.signOut(); onClose(); } }, 'sign out'),
    sure ? h('div', { className: 'acc-sure' }, h('p', { className: 'hint' }, 'This deletes your account and every saved design. It cannot be undone.'),
      h('p', { className: 'acc-alt' }, h('button', { type: 'button', className: 'lnk bad', disabled: busy, onClick: () => run(async () => { await Account.deleteAccount(); onClose(); say('Your account was deleted.'); }) }, busy ? 'one moment…' : 'delete everything'), h('button', { type: 'button', className: 'lnk', onClick: () => setSure(false) }, 'keep my account')))
      : h('button', { type: 'button', className: 'lnk', onClick: () => setSure(true) }, 'delete account'),
    error && h('p', { className: 'hint bad', role: 'alert' }, error)));
}

/* ---------- saving from a lab ---------- */
function useSave(design, savedAs) { // design: { title, lab, object, finish, pattern }
  const now = JSON.stringify(design), [state, setState] = React.useState('idle'), [last, setLast] = React.useState(savedAs ? now : null), id = React.useRef(savedAs || null), latest = React.useRef(design);
  latest.current = design;
  const save = async () => {
    if (!Account.user) return openAccount('in', save);
    const d = latest.current; id.current = id.current || crypto.randomUUID(); setState('saving');
    try { await Account.save(id.current, d); setLast(JSON.stringify(d)); }
    catch (e) { say(e.message); if (e.code === 'SignedOut') openAccount('in', save); }
    setState('idle');
  };
  return { save, busy: state === 'saving', label: state === 'saving' ? 'saving…' : last === now ? 'saved' : 'save' };
}

function Designs({ go }) {
  const u = useAccount(), [list, setList] = React.useState(null), [error, setError] = React.useState(null), [sure, setSure] = React.useState(null);
  const load = () => { setError(null); Account.designs().then(setList).catch(e => setError(e.message)); };
  React.useEffect(() => { setList(null); if (u) load(); }, [u && u.email]);
  const open = d => go('lab', { lab: LABS[d.lab] ? d.lab : 'pattern', obj: d.object, p: d.pattern, finish: d.finish, title: d.title, saved: d.id, step: 2 });
  const remove = async d => { setSure(null); try { await Account.remove(d.id); setList(l => l.filter(x => x.id !== d.id)); } catch (e) { say(e.message); } };
  const pic = d => { try { KG.panel(d.pattern, 'swatch'); return h(FlatPic, { p: { ...d.pattern, border: null, W: undefined, H: undefined, spacing: 22 }, color: FIN[d.finish] || '#5b1025' }); } catch (e) { return null; } };
  return h('div', { className: 'pg', id: 'top' }, h(TopBar, { go, here: 'my designs' }), h('section', { className: 'sc mine' }, h(M.SectionHeading, { title: 'my designs' }),
    !u ? h('div', { className: 'mine-none' }, h('p', null, 'Sign in to see the designs you saved.'), h('button', { type: 'button', className: 'acc-go', onClick: () => openAccount('in') }, 'sign in'))
      : error ? h('div', { className: 'mine-none' }, h('p', { role: 'alert' }, error), h('button', { type: 'button', className: 'acc-go', onClick: load }, 'try again'))
      : !list ? h('p', { className: 'hint', role: 'status' }, 'Opening your designs…')
      : !list.length ? h('div', { className: 'mine-none' }, h('p', null, 'Nothing saved yet. Open a lab, make something and press save.'), h('button', { type: 'button', className: 'acc-go', onClick: () => go('lab', { lab: 'jewelry' }) }, 'open the jewelry lab'))
      : h('div', { className: 'mine-g' }, list.map(d => { const thing = (KG.OBJECTS[d.object] || {}).name || 'Pattern'; return h('article', { key: d.id }, h('button', { type: 'button', className: 'mine-p', onClick: () => open(d), 'aria-label': 'Open' }, pic(d)),
        h('div', { className: 'mine-t' }, h('div', null, d.title ? h('h3', { 'data-notr': '', dir: 'auto' }, d.title) : h('h3', null, 'untitled'), h('p', { className: 'hint' }, h('span', null, d.object === 'swatch' ? 'pattern' : thing.toLowerCase()), ' · ', h('span', { 'data-notr': '' }, new Date(d.updated).toLocaleDateString(I18N.lang === 'ar' ? 'ar' : undefined, { day: 'numeric', month: 'short' })))),
          sure === d.id ? h('span', { className: 'acc-alt' }, h('button', { type: 'button', className: 'lnk bad', onClick: () => remove(d) }, 'delete'), h('button', { type: 'button', className: 'lnk', onClick: () => setSure(null) }, 'keep'))
            : h('button', { type: 'button', className: 'lnk', onClick: () => setSure(d.id) }, 'delete'))); }))), h(Foot));
}

window.KHAYAL_AR = {
  'sign in': 'تسجيل الدخول', 'Sign in': 'تسجيل الدخول', 'account': 'الحساب', 'Account': 'الحساب', 'my designs': 'تصاميمي', 'sign out': 'تسجيل الخروج',
  'email': 'البريد الإلكتروني', 'password': 'كلمة المرور', 'new password': 'كلمة مرور جديدة', 'code': 'الرمز', 'one moment…': 'لحظة…',
  'Create an account': 'أنشئ حسابًا', 'create account': 'أنشئ الحساب', 'create an account': 'أنشئ حسابًا', 'Already have an account?': 'لديك حساب؟', 'forgot password?': 'نسيت كلمة المرور؟',
  'Save your designs and open them on any device.': 'احفظ تصاميمك وافتحها من أي جهاز.', 'At least 10 characters. Your email is only used for your account.': '10 أحرف على الأقل. لا نستخدم بريدك إلا لحسابك.',
  'Check your email': 'راجع بريدك', 'We sent a 6-digit code to': 'أرسلنا رمزًا من 6 أرقام إلى', 'confirm': 'تأكيد', 'send a new code': 'أرسل رمزًا جديدًا', 'A new code is on its way.': 'الرمز الجديد في الطريق.',
  'Reset your password': 'أعد تعيين كلمة المرور', 'We will email you a code.': 'سنرسل إليك رمزًا بالبريد.', 'send the code': 'أرسل الرمز', 'back to sign in': 'ارجع لتسجيل الدخول', 'Choose a new password': 'اختر كلمة مرور جديدة', 'save password': 'احفظ كلمة المرور',
  'Skip the password next time': 'ادخل دون كلمة مرور', 'Sign in with your fingerprint, face or device PIN. It stays on your device.': 'سجّل الدخول ببصمتك أو وجهك أو رمز جهازك. تبقى على جهازك.',
  'add a passkey': 'أضف مفتاح مرور', 'use a passkey': 'استخدم مفتاح مرور', 'passkeys': 'مفاتيح المرور', 'not now': 'ليس الآن', 'remove': 'إزالة', 'Passkey added.': 'أُضيف مفتاح المرور.', 'Type your email first.': 'اكتب بريدك أولًا.',
  'Sign in to save this design. Nothing you made will be lost.': 'سجّل الدخول لحفظ هذا التصميم. لن تفقد شيئًا مما صنعته.',
  'delete account': 'حذف الحساب', 'This deletes your account and every saved design. It cannot be undone.': 'سيُحذف حسابك وكل تصاميمك المحفوظة، ولا يمكن التراجع.', 'delete everything': 'احذف كل شيء', 'keep my account': 'أبقِ حسابي', 'Your account was deleted.': 'حُذف حسابك.',
  'save': 'احفظ', 'saving…': 'جارٍ الحفظ…', 'saved': 'محفوظ', 'SAVE': 'احفظ', 'untitled': 'بلا اسم', 'delete': 'حذف', 'keep': 'إبقاء', 'Open': 'افتح', 'try again': 'حاول مرة أخرى',
  'Sign in to see the designs you saved.': 'سجّل الدخول لترى تصاميمك المحفوظة.', 'Opening your designs…': 'نفتح تصاميمك…', 'Nothing saved yet. Open a lab, make something and press save.': 'لا شيء محفوظ بعد. افتح مختبرًا واصنع شيئًا ثم اضغط احفظ.', 'open the jewelry lab': 'افتح مختبر الحُلي',
  'This email already has an account. Sign in instead.': 'لهذا البريد حساب بالفعل. سجّل الدخول.', 'That email and password don’t match.': 'البريد وكلمة المرور غير متطابقين.', 'That code isn’t right. Check the newest email.': 'الرمز غير صحيح. راجع أحدث رسالة.',
  'That code has expired. Ask for a new one.': 'انتهت صلاحية الرمز. اطلب رمزًا جديدًا.', 'Use at least 10 characters for your password.': 'استخدم 10 أحرف على الأقل لكلمة المرور.', 'Too many tries. Wait a few minutes and try again.': 'محاولات كثيرة. انتظر دقائق ثم حاول مرة أخرى.',
  'The email could not be sent. Check the address.': 'تعذّر إرسال البريد. تأكد من العنوان.', 'No connection. Try again in a moment.': 'لا يوجد اتصال. حاول بعد لحظة.', 'Something went wrong. Try again.': 'حدث خطأ. حاول مرة أخرى.', 'You were signed out. Sign in again.': 'خرجت من حسابك. سجّل الدخول مرة أخرى.',
  'This device already has a passkey for your account.': 'لهذا الجهاز مفتاح مرور لحسابك بالفعل.', 'The passkey was cancelled or not found.': 'أُلغي مفتاح المرور أو لم يُعثر عليه.', 'There is no passkey for this email yet. Use your password, then add one.': 'لا يوجد مفتاح مرور لهذا البريد بعد. ادخل بكلمة المرور ثم أضف واحدًا.',
  'You can save up to 100 designs. Delete one to make room.': 'يمكنك حفظ 100 تصميم. احذف واحدًا لتوفير مكان.',
};
