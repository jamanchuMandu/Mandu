/* 자만추 문파 알림 서버 함수
   - busCreated   : 문파원이 버스를 만들면 → 알림 받기를 켠 모든 기기에 알림
   - notifyCreated: 출석체크 파일이 공지·출석부 알림을 요청하면 → 알림 보내고 요청 지움
   켜기·끄기는 Firestore config/push 문서 (출석체크 파일 🔔 알림 설정에서 바꿈) */
const { onDocumentCreated } = require('firebase-functions/v2/firestore');
const { setGlobalOptions } = require('firebase-functions/v2');
const admin = require('firebase-admin');
admin.initializeApp();

// ★ Firestore 데이터베이스 위치와 같게 (Firebase 콘솔 → Firestore → 데이터베이스 위치)
//   서울 asia-northeast3 / 도쿄 asia-northeast1 / 미국 nam5 → us-central1
const REGION = 'asia-northeast3';
setGlobalOptions({ region: REGION, maxInstances: 2 });

const SITE = 'https://jamanchumandu.github.io/Mandu/';
const BAD = ['messaging/registration-token-not-registered', 'messaging/invalid-registration-token', 'messaging/invalid-argument'];

async function settings() {
  const d = await admin.firestore().doc('config/push').get();
  return d.exists ? d.data() : {};
}

// kind: notice / attendance / bus / test — 문파원이 끈 종류는 그 기기에 보내지 않음
async function sendAll(kind, title, body, hash, tag) {
  const db = admin.firestore();
  const snap = await db.collection('pushTokens').get();
  const tokens = snap.docs.filter(d => { const k = d.get('kinds'); return kind === 'test' || !k || k[kind] !== false; }).map(d => d.id);
  let sent = 0;
  for (let i = 0; i < tokens.length; i += 500) {
    const chunk = tokens.slice(i, i + 500);
    const res = await admin.messaging().sendEachForMulticast({
      tokens: chunk,
      webpush: {
        notification: { title, body, icon: SITE + 'icon-192.png', badge: SITE + 'badge.png?v=4', tag: tag || 'jamanchu' },
        fcmOptions: { link: SITE + (hash || '') },
      },
    });
    res.responses.forEach((r, k) => {
      if (r.success) sent++;
      else if (BAD.includes(r.error && r.error.code)) db.collection('pushTokens').doc(chunk[k]).delete().catch(() => {});   // 앱을 지운 기기는 정리
    });
  }
  console.log(`알림 "${title}" → ${sent}/${tokens.length}대`);
  return sent;
}

const kst = d => d.toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false });

exports.busCreated = onDocumentCreated('buses/{id}', async (event) => {
  const s = await settings();
  if (s.bus !== true) return;                          // 관리자가 버스 알림을 켜야만 보냄
  const b = event.data.data() || {};
  const drivers = (b.drivers || []).concat(b.driver ? [b.driver] : []);
  const when = b.time && b.time.toDate ? kst(b.time.toDate()) : '';
  const who = drivers.length ? `기사 ${drivers.join(', ')}` : '🙋 기사 구하는 중';
  const n = (b.riders || []).length + drivers.length;
  await sendAll('bus', '🚌 새 버스가 떴어요', `${b.title || '버스'} · ${when} · ${who} · ${n}/${b.seats || 4}명`, '#bus', 'bus-' + event.params.id);
});

exports.notifyCreated = onDocumentCreated('notify/{id}', async (event) => {
  const n = event.data.data() || {};
  await event.data.ref.delete().catch(() => {});
  const s = await settings();
  if (n.kind && n.kind !== 'test' && s[n.kind] !== true) return;   // 꺼 둔 종류는 보내지 않음
  await sendAll(n.kind || 'notice', String(n.title || '자만추 문파'), String(n.body || ''), n.hash || '#home', n.kind || 'notice');
});
