/**
 * MyMoments 單選隱私鎖屏模組（關閉 / PIN 碼 / Face ID・Touch ID）
 * - PIN 使用 Web Crypto SHA-256 + 隨機 Salt 雜湊儲存於本機 localStorage
 * - 生物辨識採用 WebAuthn Platform Authenticator（iOS 16.4+ Standalone PWA）
 */
(function (global) {
  const LOCK_KEY = 'mymoments_lock_cfg_v1';

  function loadConfig() {
    try {
      const raw = localStorage.getItem(LOCK_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) { /* ignore */ }
    return { mode: 'off', pinHash: '', pinSalt: '', pinLength: 4, credId: '' };
  }

  function saveConfig(cfg) {
    localStorage.setItem(LOCK_KEY, JSON.stringify(cfg));
  }

  function toBase64(bytes) {
    let bin = '';
    const arr = new Uint8Array(bytes);
    for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
    return btoa(bin);
  }

  function fromBase64(str) {
    const bin = atob(str);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  }

  async function hashPin(pin, salt) {
    const data = new TextEncoder().encode(String(salt) + ':' + String(pin));
    const buf = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  function randomSalt() {
    const arr = new Uint8Array(16);
    crypto.getRandomValues(arr);
    return Array.from(arr).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  async function setPin(pin) {
    const clean = String(pin || '').replace(/\D/g, '');
    if (clean.length < 4 || clean.length > 6) {
      throw new Error('請輸入 4 到 6 碼數字 PIN');
    }
    const salt = randomSalt();
    const hash = await hashPin(clean, salt);
    const cfg = {
      mode: 'pin',
      pinHash: hash,
      pinSalt: salt,
      pinLength: clean.length,
      credId: ''
    };
    saveConfig(cfg);
    return cfg;
  }

  async function verifyPin(pin) {
    const cfg = loadConfig();
    if (cfg.mode !== 'pin' || !cfg.pinHash || !cfg.pinSalt) return true;
    const h = await hashPin(String(pin || ''), cfg.pinSalt);
    return h === cfg.pinHash;
  }

  function isWebAuthnSupported() {
    return typeof window !== 'undefined' && !!window.PublicKeyCredential && !!navigator.credentials;
  }

  async function enableBiometric(userLabel) {
    if (!isWebAuthnSupported()) {
      throw new Error('目前瀏覽器不支援 Face ID / Touch ID，請改用 PIN 碼');
    }
    const challenge = new Uint8Array(32);
    crypto.getRandomValues(challenge);
    const userId = new Uint8Array(16);
    crypto.getRandomValues(userId);

    const cred = await navigator.credentials.create({
      publicKey: {
        challenge: challenge,
        rp: { name: 'MyMoments' },
        user: {
          id: userId,
          name: String(userLabel || 'owner') + '@mymoments.local',
          displayName: String(userLabel || 'MyMoments')
        },
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },   // ES256
          { type: 'public-key', alg: -257 }  // RS256
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
          residentKey: 'preferred'
        },
        timeout: 60000
      }
    });

    if (!cred) throw new Error('生物辨識註冊已取消');
    const cfg = {
      mode: 'webauthn',
      pinHash: '',
      pinSalt: '',
      pinLength: 4,
      credId: toBase64(cred.rawId)
    };
    saveConfig(cfg);
    return cfg;
  }

  async function verifyBiometric() {
    const cfg = loadConfig();
    if (cfg.mode !== 'webauthn' || !cfg.credId) return true;
    if (!isWebAuthnSupported()) throw new Error('裝置不支援生物辨識');

    const challenge = new Uint8Array(32);
    crypto.getRandomValues(challenge);

    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge: challenge,
        allowCredentials: [{
          type: 'public-key',
          id: fromBase64(cfg.credId),
          transports: ['internal']
        }],
        userVerification: 'required',
        timeout: 60000
      }
    });
    return !!assertion;
  }

  function disableLock() {
    saveConfig({ mode: 'off', pinHash: '', pinSalt: '', pinLength: 4, credId: '' });
  }

  global.MyMomentsLock = {
    loadConfig,
    setPin,
    verifyPin,
    enableBiometric,
    verifyBiometric,
    disableLock,
    isWebAuthnSupported,
    _hashPinForTest: hashPin
  };
})(window);
