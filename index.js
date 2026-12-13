/* 자만추 문파 알림 서버 함수
   - busCreated   : 문파원이 버스를 만들면 → 알림 받기를 켠 모든 기기에 알림
   - notifyCreated: 출석체크 파일이 공지·출석부 알림을 요청하면 → 알림 보내고 요청 지움
   켜기·끄기는 Firestore config/push 문서 (출석체크 파일 🔔 알림 설정에서 바꿈) */
const { onDocumentCreated, onDocumentWritten } = require('firebase-functions/v2/firestore');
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
// names 를 주면 그 닉네임으로 등록된 기기에만 보냄 (레이드 매칭)
async function sendAll(kind, title, body, hash, tag, names) {
  const db = admin.firestore();
  const snap = await db.collection('pushTokens').get();
  const tokens = snap.docs.filter(d => {
    if (names) return names.includes(d.get('name'));
    const k = d.get('kinds'); return kind === 'test' || !k || k[kind] !== false;
  }).map(d => d.id);
  if (!tokens.length) return 0;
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
  if (b.auto) return;                                  // 레이드 자동 매칭 파티는 해당 4명에게만 따로 보냄
  const when0 = b.time && b.time.toDate ? kst(b.time.toDate()) : '';
  if (b.kind === 'try') {                              // ⚔ 트라이 파티 (기사 없이 같이)
    const rs = b.riders || [];
    await sendAll('bus', '⚔ 트라이 파티 모집', `${b.title || '트라이'} · ${when0} · ${rs.join(', ')} · ${rs.length}/${b.seats || 4}명`, '#bus', 'bus-' + event.params.id);
    return;
  }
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

/* ⚔ 레이드 매칭
   문파원이 raidQueue 에 [공격력 · 가능한 단계 · 가능 시간대]를 등록해 두면,
   같은 단계 + 같은 시간에 가능한 사람이 4명 모이는 순간 파티(buses, kind:'try', auto:true)를 만들고
   그 4명에게 알림을 보냄. 매칭된 사람은 대기열에서 빠짐. 먼저 등록한 사람이 먼저 매칭됨 */
// 몇 분 이상 겹쳐야 파티로 묶을지: 출석체크 파일의 '겹치는 시간'(data.json → bus.overlap), 없으면 15분
async function overlapMs() {
  try {
    const r = await fetch(SITE + 'data.json?t=' + Date.now());
    const n = +(((await r.json()).bus || {}).overlap);
    if (n >= 5 && n <= 240) return n * 60e3;
  } catch (e) { console.log('data.json 읽기 실패 → 기본 15분', e.message); }
  return 15 * 60e3;
}
const GRID = 5 * 60e3;       // 시작 시간 후보는 5분 단위
const CAP = 4;

// 순수 계산: q = 대기열 [{name, atk, stages, slots:[{s,e}], created}] → 가장 빠른 시간·높은 단계의 4명
function findMatch(q, now, RAID_MS) {
  const ms = v => (v && v.toMillis ? v.toMillis() : +v || 0);
  const slots = x => (x.slots || []).map(s => [ms(s.s), ms(s.e)]);
  const times = new Set();
  q.forEach(x => slots(x).forEach(([s, e]) => {
    for (let t = Math.ceil(Math.max(s, now + 5 * 60e3) / GRID) * GRID; t + RAID_MS <= e; t += GRID) times.add(t);
  }));
  const stages = [...new Set(q.flatMap(x => x.stages || []))].sort((a, b) => b - a);   // 높은 단계부터
  for (const t of [...times].sort((a, b) => a - b)) {                                  // 빠른 시간부터
    for (const st of stages) {
      const ok = q.filter(x => (x.stages || []).includes(st) && slots(x).some(([s, e]) => s <= t && t + RAID_MS <= e))
                  .sort((a, b) => ms(a.created) - ms(b.created));
      if (ok.length >= CAP) return { st, t, pick: ok.slice(0, CAP) };
    }
  }
  return null;
}
exports._findMatch = findMatch;

async function matchOnce(RAID_MS) {
  const db = admin.firestore();
  const made = await db.runTransaction(async tx => {
    const snap = await tx.get(db.collection('raidQueue'));
    const now = Date.now();
    const ms = v => (v && v.toMillis ? v.toMillis() : 0);
    const all = snap.docs.map(d => ({ ref: d.ref, ...d.data() }));
    const expired = all.filter(x => ms(x.until) <= now);
    const q = all.filter(x => ms(x.until) > now);
    const m = findMatch(q, now, RAID_MS);
    if (m) {
        const { st, t, pick } = m, ref = db.collection('buses').doc();
        const title = `${pick[0].dg || '레이드'} ${st}단계`.slice(0, 30);
        tx.set(ref, {
          kind: 'try', auto: true, dungeon: 'ss', title, time: admin.firestore.Timestamp.fromMillis(t), seats: CAP,
          memo: '⚔ 자동 매칭 파티', drivers: [], riders: pick.map(x => x.name),
          atk: Object.fromEntries(pick.map(x => [x.name, x.atk || 0])), owner: 'auto',
          created: admin.firestore.FieldValue.serverTimestamp(),
        });
        pick.forEach(x => tx.delete(x.ref));
        expired.forEach(x => tx.delete(x.ref));
        return { title, t, names: pick.map(x => x.name), id: ref.id };
    }
    expired.forEach(x => tx.delete(x.ref));
    return null;
  });
  if (made) {
    await sendAll('raid', '🎉 레이드 파티가 만들어졌어요!', `${made.title} · ${kst(new Date(made.t))} · ${made.names.join(', ')}`, '#bus', 'raid-' + made.id, made.names);
  }
  return made;
}

exports.raidMatch = onDocumentWritten('raidQueue/{id}', async (event) => {
  if (!event.data.after.exists) return;                // 취소·매칭으로 지워질 때는 다시 볼 필요 없음
  const ov = await overlapMs();
  for (let i = 0; i < 5; i++) { if (!(await matchOnce(ov))) break; }
});
