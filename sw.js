// 자만추 문파 앱
// 1) 항상 인터넷의 최신 내용을 먼저 보여 주고, 끊겼을 때만 마지막으로 본 화면
// 2) 알림(공지·출석부·버스) 받기 — Firebase 메시징
// 알림이 오면 앱 아이콘에 빨간 점(배지) — 앱을 열면 지워짐 (아이폰·PC 지원, 안드로이드는 알림 자체로 점이 생김)
self.addEventListener('push', e => {
  if (self.navigator && self.navigator.setAppBadge) e.waitUntil(self.navigator.setAppBadge().catch(() => {}));
});
try{   // 알림 부품을 못 불러와도 앱(화면 저장)은 그대로 동작하도록
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js',
              'https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js');
firebase.initializeApp({
  apiKey: "AIzaSyD7P1GaXi1g_l6AvQJAwg95oKTLuy0Ikr4",
  authDomain: "jamanchu-bus.firebaseapp.com",
  projectId: "jamanchu-bus",
  storageBucket: "jamanchu-bus.firebasestorage.app",
  messagingSenderId: "119494543447",
  appId: "1:119494543447:web:a22862f8fc4dbff3f2fb12"
});
firebase.messaging();   // 알림이 오면 자동으로 띄우고, 누르면 해당 탭으로 열림
}catch(e){}

const CACHE = 'jamanchu-v3';
self.addEventListener('install', e => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;   // Firebase·폰트 등 다른 사이트는 건드리지 않음
  if (/\.(mp4|webm)$/i.test(new URL(req.url).pathname)) return;                     // 영상은 브라우저에 맡김
  e.respondWith(fetch(req).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req)));
});
