'use strict';
const SRC_DOC = document.documentElement.cloneNode(true); // 開場時的原始 DOM,下載/複製單檔時以此為底
/* 組出可單獨開啟的單檔 HTML:把外部 style.css / game.js 抓回來內嵌;
   單檔版沒有外部引用,直接序列化即可。抓不到外部檔(例如用 file:// 開三檔版被瀏覽器擋)就丟出錯誤,由呼叫端明講,不再默默給出打不開的檔案。 */
async function buildStandaloneHTML(){
  const doc = SRC_DOC.cloneNode(true);
  for(const link of [...doc.querySelectorAll('link[rel="stylesheet"][href]')]){
    const css = await (await fetch(link.getAttribute('href'))).text();
    const st = document.createElement('style'); st.textContent = css;
    link.replaceWith(st);
  }
  for(const sc of [...doc.querySelectorAll('script[src]')]){
    const js = await (await fetch(sc.getAttribute('src'))).text();
    const el = document.createElement('script'); el.textContent = js;
    sc.replaceWith(el);
  }
  return '<!DOCTYPE html>\n' + doc.outerHTML;
}
const MISS = new Set(), $ = s => document.querySelector(s) || (MISS.has(s) || (MISS.add(s), console.warn('找不到元素:', s)), document.createElement('div')), $$ = s => [...document.querySelectorAll(s)];
const KEY = 'arena_clone_v1'; // 沿用舊存檔:等級/資源保留,英雄直接換成新陣容
const DEBUG_UNLOCK_ALL = true; // 偵錯模式:true=全角色暫時解鎖(不寫入存檔 own,原本解鎖紀錄不變);改 false 恢復原本鎖定;也可改成名單如 [0,1,2] 只解鎖指定角色
function isUnlocked(i){ return DEBUG_UNLOCK_ALL===true || (Array.isArray(DEBUG_UNLOCK_ALL)&&DEBUG_UNLOCK_ALL.includes(i)) || S.own.includes(i); }
const MAXLV = 9;
/* 角色升級:金幣與該角色專屬經驗值分開、二選一,只扣玩家選的那一種,另一種完全不動;兩種費用都固定比率逐級乘 2
   經驗費用:1→2 需 2 點、2→3 需 4、3→4 需 8…(2^目前等級)
   金幣費用:1→2 需 100、之後 200、400、800…(100×2^(目前等級-1)) */
const XP_REQ = lv => Math.pow(2, lv);
const COIN_REQ = lv => 100 * Math.pow(2, lv - 1);
const MATCH_TIME = 180, START_BOUNTY = 100, DOUBLE_AT = 30; // 180 秒保底,最後 30 秒雙倍賞金
const SETTLE_BOUNTY = 800, SETTLE_HOLD = 10, CENTER_R = 150, EARLY_SETTLE_MIN = 600; // 死亡時賞金未滿 $600 不能結算 // 賞金達 $800 後在中央結算中圈守住 10 秒完成結算
const HAMMER_DMG = 420, HAMMER_CD = 1.6; // 滅建國鐵鎚單次命中基礎傷害(去/回程各一次,隨等級倍率)與回手後冷卻;只削鐵鎚,不連動大招響指
const BURN_DPS = 60, BURN_DUR = 3, BURN_TICK = 0.5; // 小渙熊仇恨灼燒:每秒 60、持續 3 秒、每 0.5 秒跳 30(總計 180),重新命中只刷新不疊加
const WEB_ROOT_DUR = 1.0, WEB_SLOW_DUR = 2.0, WEB_SLOW_MUL = .55; // 蜘蛛阿弟大招蛛網:命中先定住 1.0 秒(不能移動/位移,可放技能),結束後緩速 45%(移速×0.55)2.0 秒;重複命中刷新時間、緩速幅度不疊加
const FINAL_AT = 90, ZONE_R0 = 950, ZONE_R1 = 150, ZONE_R2 = 80, ZONE_DPS = 300; // 滿 90 秒無人結算:決戰圈啟動,取消重生;安全圈半徑 950→(60 秒)150→(到 180 秒)80,圈外每秒 300 傷害

/* 英雄陣容:沒有普攻,只有技能一(短冷卻)/技能二(長冷卻)/大招(充能)
   dmg 技能一每顆傷害 / cd 技能一冷卻秒 / sh 同時顆數 / bn 連發顆數 / rg 射程 / bs 彈速 / pi 穿透 */
const B = [
  { n:'滅建國', i:'👽', c:'#8b3fd9', role:'宇宙級討債人', hp:4200, dmg:520, spd:175, rg:460, cd:1.6, /* dmg 為大招響指基礎;鐵鎚傷害獨立用 HAMMER_DMG=420,回手後冷卻 1.6 秒,飛行中不可再丟 */ sh:1, spr:0, bn:1, bi:0, bs:620, pi:1,
    s1:'鐵鎚飛擲', s1t:'hammer', s2:'無限屏障', s2t:'barrier', s2cd:11, su:'snap', sun:'無限響指' },
  { n:'小渙熊', i:'🐻', c:'#c98a4b', role:'嘴砲拉仇恨專家', hp:3000, dmg:260, spd:210, rg:250, cd:3.2, sh:1, spr:0, bn:1, bi:0, bs:600, pi:0,
    s1:'嘲笑', s1t:'taunt', s2:'廢鐵火箭炮', s2t:'rocket', s2cd:9, su:'ring', sun:'全場嘲笑連環炮' },
  { n:'綠巨漢', i:'🧌', c:'#3fae4a', role:'拆樓級坦克', hp:6800, dmg:620, spd:180, rg:160, cd:2.4, sh:1, spr:0, bn:1, bi:0, bs:600, pi:0,
    s1:'重拳砸地', s1t:'slam', s2:'跳躍砸地', s2t:'leap', s2cd:10, su:'bigslam', sun:'大地粉碎' },
  { n:'生鏽俠', i:'🦾', c:'#d94f4f', role:'二手裝甲火力手', hp:3650, dmg:185, spd:200, rg:440, cd:1.8, sh:1, spr:0, bn:4, bi:80, bs:680, pi:0,
    s1:'掌心炮', s1t:'burst', s2:'微型飛彈', s2t:'missiles', s2cd:9, su:'barrage', sun:'全彈發射' },
  { n:'鄰里隊長', i:'🛡️', c:'#2f6df6', role:'社區巡守隊長', hp:4600, dmg:430, spd:195, rg:420, cd:2.4, sh:1, spr:0, bn:1, bi:0, bs:640, pi:1,
    s1:'盾牌飛擲', s1t:'shieldthrow', s2:'格擋衝鋒', s2t:'guard', s2cd:10, su:'shield', sun:'聯盟集結' },
  { n:'電工阿雷', i:'⚡', c:'#f2c230', role:'水電行雷神', hp:3600, dmg:380, spd:200, rg:450, cd:2.2, sh:1, spr:0, bn:1, bi:0, bs:760, pi:0,
    s1:'落雷', s1t:'lightning', s2:'充電加速', s2t:'charge', s2cd:10, su:'ring', sun:'雷霆萬鈞' },
  { n:'雞眼射手', i:'🏹', c:'#a85fd9', role:'百步穿楊(看心情)', hp:2700, dmg:780, spd:185, rg:620, cd:2.6, sh:1, spr:0, bn:1, bi:0, bs:980, pi:1,
    s1:'穿雲箭', s1t:'arrow', s2:'散射箭雨', s2t:'arrowrain', s2cd:9, su:'big', sun:'爆裂箭' },
  { n:'蜘蛛阿弟', i:'🕷️', c:'#e02b3c', role:'鄰家好阿弟', hp:3200, dmg:300, spd:225, rg:400, cd:1.8, sh:1, spr:0, bn:2, bi:110, bs:660, pi:0,
    s1:'蛛網彈', s1t:'web', s2:'盪蛛絲', s2t:'swing', s2cd:8, su:'fan', sun:'蛛網連射' },
  { n:'怪醫生', i:'🧙', c:'#3ed6b5', role:'密醫界至尊法師', hp:3300, dmg:210, spd:200, rg:460, cd:2.0, sh:1, spr:0, bn:3, bi:120, bs:580, pi:0,
    s1:'魔法彈', s1t:'magic', s2:'時間回溯', s2t:'rewind', s2cd:12, su:'heal', sun:'時間逆轉' },
  { n:'黑貓俠', i:'🐈‍⬛', c:'#5a5f7a', role:'夜市守護者', hp:3800, dmg:520, spd:230, rg:270, cd:2.4, sh:1, spr:0, bn:1, bi:0, bs:700, pi:0,
    s1:'利爪衝刺', s1t:'clawdash', s2:'振金護體', s2t:'vibranium', s2cd:10, su:'dash', sun:'暗影連斬' }
];
const lvMul = lv => 1 + .1 * (lv - 1);
function skillDesc(d, lv) {
  const m = lvMul(lv), dm = Math.round(d.dmg * m), f = Math.round;
  const s1 = {
    hammer: `擲出鐵鎚穿透所有敵人(命中不消失),去程與回程各造成 ${Math.round(HAMMER_DMG*m)} 傷害;鐵鎚飛行中不能再丟,飛回手中後冷卻 ${HAMMER_CD} 秒才能再丟`,
    taunt: `放聲嘲笑周圍敵人:不造成瞬間傷害,改掛上「仇恨灼燒」每秒 ${BURN_DPS} 傷害、持續 ${BURN_DUR} 秒(每 ${BURN_TICK} 秒跳 ${BURN_DPS*BURN_TICK} 點,總計 ${BURN_DPS*BURN_DUR}),重新命中只刷新時間不疊加;3.5 秒內附近被嘲笑的敵人會優先把小渙熊當目標`,
    slam: `重拳砸地,對前方扇形範圍造成 ${dm} 傷害並擊退敵人`,
    burst: `連射 ${d.bn} 發掌心炮,每發 ${dm} 傷害(全中 ${dm * d.bn})`,
    shieldthrow: `擲出盾牌造成 ${dm} 傷害,命中後自動彈跳到附近另一名敵人(最多彈跳 2 次)`,
    lightning: `召喚落雷造成 ${dm} 傷害,並連鎖電擊附近一名敵人(50% 傷害)`,
    arrow: `射出穿透長箭,造成 ${dm} 傷害,射程全聯盟最遠`,
    web: `連射 ${d.bn} 發蛛網彈,每發 ${dm} 傷害並緩速敵人 45%(2 秒)`,
    magic: `連射 ${d.bn} 發魔法彈,每發 ${dm} 傷害(全中 ${dm * d.bn})`,
    clawdash: `向前衝刺揮爪,對路徑上敵人造成 ${dm} 傷害`
  }[d.s1t];
  const s2 = {
    barrier: '展開無限屏障:4 秒護盾(受傷 -50%)並回復 20% 生命',
    rocket: `廢鐵火箭炮扇形齊射 5 發,每發 ${f(dm * .9)} 傷害(冷卻 ${d.s2cd} 秒;大招火箭狂暴期間冷卻只有 0.5 秒)`,
    leap: `跳躍衝刺撞向敵人,路徑上敵人受 ${f(dm * 1.1)} 傷害`,
    missiles: `微型飛彈扇形齊射 5 發,每發 ${f(dm * 1.6)} 傷害`,
    guard: '舉盾衝鋒:3 秒護盾(受傷 -50%)且移速 +40%',
    charge: '充電:4 秒傷害 +30%、3 秒移速 +40%',
    arrowrain: `散射 5 支箭,每支 ${f(dm * .45)} 傷害`,
    swing: '盪蛛絲快速位移,並獲得 2 秒移速 +40%',
    rewind: '時間回溯:立刻回復 45% 最大生命',
    vibranium: '振金護體:3 秒護盾(受傷 -50%)且移速 +40%'
  }[d.s2t];
  const t = dm * d.sh * d.bn, hp = d.hp * m;
  const ult = {
    snap: `打一個響指:全場敵人受 ${f(t * 1.1)} 傷害並緩速 2 秒`,
    ring: d.n === '小渙熊' ? `大聲嘲笑周圍敵人:掛上仇恨灼燒(每秒 ${BURN_DPS} 傷害、持續 ${BURN_DUR} 秒)並拉仇恨(附近敵人優先把小渙熊當目標),同時向四周連環開炮,每發 ${f(t * .55)} 傷害;並立即刷新廢鐵火箭炮冷卻,進入 5 秒火箭狂暴:期間每次放火箭後冷卻只有 0.5 秒,可連續發射` : `向四周射出 12 道雷電,每道 ${f(t * .35)} 傷害`,
    bigslam: `躍起全力砸地:大範圍敵人受 ${f(t * 1.6)} 傷害並被震飛`,
    barrage: `全彈發射:向四周射出 16 發飛彈,每發 ${f(t * .3)} 傷害`,
    shield: `聯盟集結:4 秒護盾(受傷 -50%)並回復 30% 生命(約 ${f(hp * .3)})`,
    big: `1 支爆裂穿透箭,傷害 ${f(t * 2.2)},無視大樓,射程 ×1.3`,
    fan: `扇形連射 7 發蛛網,每發 ${f(t * .35)} 傷害;命中敵人先被蛛網定住 ${WEB_ROOT_DUR.toFixed(1)} 秒(完全不能移動/位移,但可放技能反擊),定住結束後再緩速 45% ${WEB_SLOW_DUR.toFixed(1)} 秒;重複命中刷新時間,緩速幅度不疊加`,
    heal: `時間逆轉:回復 70% 生命(約 ${f(hp * .7)})並獲得 3 秒護盾`,
    dash: `暗影連斬:高速衝刺,撞到的每個敵人受 ${f(t * 1.3)} 傷害,並撞毀路上的大樓`
  }[d.su];
  return { s1, s2, ult };
}
// 戰利品箱獎池:只有角色經驗值(70%)與金幣(30%);稀有度決定數量
const RAR = [
  { n:'普通', c:'#9a9a9a', w:55, xp:2,  coin:80 },
  { n:'稀有', c:'#5db3ff', w:27, xp:4,  coin:160 },
  { n:'史詩', c:'#c77dff', w:13, xp:8,  coin:320 },
  { n:'傳說', c:'#ffc83a', w:5,  xp:16, coin:640 }
];
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const shuf = a => [...a].sort(()=>Math.random()-.5);
const wpick = w => { let t = Math.random() * w.reduce((a,b)=>a+b,0); for (let i=0;i<w.length;i++) if ((t-=w[i])<0) return i; return 0; };

// 賞金升級商店:永久升級,每項 5 級,用金幣購買,效果逐級上升
const UPG = [
  { id:'bounty', n:'賞金加碼', i:'💰', d:lv=>`擊倒敵人獲得的賞金 +${lv*10}%`, max:5, cost:[100,200,350,550,800] },
  { id:'recover', n:'死亡回本', i:'🧾', d:lv=>`復活賞金清零時,失去賞金的 ${lv*10}% 換回成金幣(結算發放)`, max:5, cost:[100,200,350,550,800] },
  { id:'hunter', n:'通緝獵手', i:'🎯', d:lv=>`對通緝目標造成的傷害 +${lv*4}%`, max:5, cost:[120,240,400,600,900] },
  { id:'armor', n:'通緝護甲', i:'🦺', d:lv=>`自己是通緝目標時,受到的傷害 -${lv*2}%(抵銷通緝的 +5%)`, max:5, cost:[120,240,400,600,900] },
  { id:'insurance', n:'賞金保險', i:'🏦', d:lv=>`復活時保留 ${lv*5}% 賞金(其餘清零;立即結算離場則全額保留)`, max:5, cost:[100,200,350,550,800] },
  { id:'streak', n:'連殺加碼', i:'🔥', d:lv=>`連殺每多 1 殺,賞金額外 +${lv*5}%`, max:5, cost:[150,300,500,750,1100] }
];
const upLv = id => (S.up && S.up[id]) || 0;

// 任務池:每小時依當地日期+小時抽 4 個不同類型,整點重置進度;獎勵只有金幣/戰利品箱/目前選取角色經驗值
const QD = [
  { id:'play2',  cat:'play',   t:'完成 2 場賞金戰', k:'play', g:2, rw:{coins:120} },
  { id:'play4',  cat:'play',   t:'完成 4 場賞金戰', k:'play', g:4, rw:{chestN:1} },
  { id:'kill8',  cat:'kill',   t:'累計擊倒 8 名敵人', k:'kill', g:8, rw:{xp:4} },
  { id:'killS',  cat:'kill',   t:'單場擊倒 4 名敵人', k:'kill', mx:1, g:4, rw:{coins:150} },
  { id:'bty3k',  cat:'bounty', t:'累計賺取 3000 賞金', k:'bounty', g:3000, rw:{coins:180} },
  { id:'btyS',   cat:'bounty', t:'單場賺取 1500 賞金', k:'bounty', mx:1, g:1500, rw:{xp:8} },
  { id:'hold5',  cat:'hold',   t:'累計在結算中圈守圈 5 秒', k:'hold', g:5, rw:{chestN:1} },
  { id:'holdS',  cat:'hold',   t:'單場守圈累積 8 秒', k:'holdBest', mx:1, g:8, rw:{xp:8} },
  { id:'box3',   cat:'box',    t:'打破 3 個金庫/金幣箱', k:'box', g:3, rw:{coins:120} },
  { id:'boxS',   cat:'box',    t:'單場打破 2 個金庫/金幣箱', k:'box', mx:1, g:2, rw:{xp:4} },
  { id:'cube8',  cat:'cube',   t:'累計撿 8 枚賞金幣', k:'cube', g:8, rw:{coins:100} },
  { id:'final1', cat:'final',  t:'活到 90 秒決戰圈啟動', k:'final', g:1, rw:{chestN:1} },
  { id:'settle1',cat:'settle', t:'完成結算奪冠(守中圈或決戰最後存活)', k:'settle', g:1, rw:{chestN:1,xp:8} },
  { id:'ult3',   cat:'ult',    t:'施放大招 3 次', k:'ult', g:3, rw:{coins:120} },
  { id:'ultS',   cat:'ult',    t:'單場施放大招 2 次', k:'ult', mx:1, g:2, rw:{xp:4} },
  { id:'dmg20k', cat:'dmg',    t:'累計造成 20000 點傷害', k:'dmg', g:20000, rw:{coins:160} },
  { id:'want2',  cat:'wanted', t:'擊倒通緝第一名 2 次', k:'wanted', g:2, rw:{xp:8} },
  { id:'reach8', cat:'reach',  t:'單場賞金達到 $800', k:'reach800', mx:1, g:1, rw:{coins:150} },
  { id:'early6', cat:'early',  t:'死亡時以 $600 以上賞金立即結算 1 次', k:'early600', g:1, rw:{xp:4} },
  { id:'win1',   cat:'win',    t:'以賞金第 1 名結束比賽', k:'win', g:1, rw:{chestN:1} },
  { id:'heal4k', cat:'heal',   t:'累計回復 4000 點生命', k:'heal', g:4000, rw:{coins:100} }
];
const QSLOTS = 4;
function seedFrom(str){ let h=2166136261; for(let i=0;i<str.length;i++){ h^=str.charCodeAt(i); h=Math.imul(h,16777619); } return h>>>0; }
function mulberry32(a){ return function(){ a|=0; a=a+0x6D2B79F5|0; let t=Math.imul(a^a>>>15,1|a); t=t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/4294967296; }; }
function newQuests() { // 同一小時內重開遊戲抽到同一組;跨整點自動換新組、進度重置
  const rng = mulberry32(seedFrom(winKey()));
  const pool = [...QD];
  for (let i=pool.length-1;i>0;i--){ const j=Math.floor(rng()*(i+1)); [pool[i],pool[j]]=[pool[j],pool[i]]; }
  const picked=[], cats=new Set();
  for (const q of pool){ if (picked.length>=QSLOTS) break; if (cats.has(q.cat)) continue; cats.add(q.cat); picked.push(q.id); }
  return { key:winKey(), p:{}, done:{}, slots:picked };
}

/* ================= 存檔 ================= */
const winKey = ()=>{ const d=new Date(); return d.getFullYear()+'-'+(d.getMonth()+1)+'-'+d.getDate()+'-'+d.getHours(); }; // 當地日期+小時
const winLeft = ()=>{ const d=new Date(); return 3600000 - (d.getMinutes()*60000 + d.getSeconds()*1000 + d.getMilliseconds()); }; // 距下個整點毫秒
function newSave() {
  return { name:'', device:'', coins:150, gems:10, sel:0, own:[0,1], chestN:0, // device:''=未選(依裝置自動預選)/'desktop'/'mobile',選了存進存檔
    bs:B.map(()=>({lv:1,xp:0})), up:{},
    q:{key:'',p:{},done:{},slots:[]} };
}
let S;
const store = { m:null,
  get(){ try{return localStorage.getItem(KEY);}catch(e){return this.m;} },
  set(v){ this.m=v; try{localStorage.setItem(KEY,v);}catch(e){} },
  remove(){ this.m=null; try{localStorage.removeItem(KEY);}catch(e){} } };
{ // 只讀回現行欄位:舊存檔的已下線欄位直接捨棄,不影響金幣/等級/解鎖
  const d = newSave(); S = d;
  let old = {};
  try { old = JSON.parse(store.get()||'{}')||{}; for (const k in d) if (k in old) S[k]=old[k]; } catch(e){}
  for (const k of ['coins','gems','chestN']) if (!Number.isFinite(S[k])) S[k]=d[k];
  if (Number.isFinite(old.hang)) S.chestN += old.hang; // 舊「首富確定箱」併入一般戰利品箱,不讓玩家損失
  if (!Array.isArray(S.own)||!S.own.length) S.own=d.own;
  S.own = S.own.filter(i=>i>=0&&i<B.length); if (!S.own.length) S.own=d.own;
  const oldBs = Array.isArray(S.bs)?S.bs:[];
  S.bs = B.map((_,i)=>({ lv:clamp(Math.round((oldBs[i]&&oldBs[i].lv)||1),1,MAXLV),
                          xp:Math.max(0,Math.floor((oldBs[i]&&oldBs[i].xp)||0)) })); // 舊存檔沒有經驗值欄位:從 0 開始,等級保留
  if (!S.q||typeof S.q!=='object'||!S.q.p||!S.q.done) S.q=d.q;
  if (!S.up||typeof S.up!=='object') S.up={};
  if (typeof S.name!=='string') S.name='';
  if (S.device!=='desktop'&&S.device!=='mobile') S.device=''; // 舊存檔沒有 device:未選,依裝置自動預選
}
if (!isUnlocked(S.sel)) S.sel=S.own[0]; // 偵錯解鎖時保留選角,不覆寫存檔 own
const save = ()=>store.set(JSON.stringify(S));
function toast(t){ const e=$('#toast'); e.textContent=t; e.classList.add('show'); clearTimeout(toast.t); toast.t=setTimeout(()=>e.classList.remove('show'),1900); }
function give(rw){ for (const k in rw){ if(k==='xp') S.bs[S.sel].xp+=rw[k]; else S[k]+=rw[k]; } } // xp = 目前選取角色的專屬經驗值
const rwTxt = rw => Object.entries(rw).map(([k,v])=>({coins:'🪙金幣+',gems:'💎',chestN:'🎁戰利品箱×',xp:'⭐目前選取角色經驗+'}[k])+v).join(' ');
function checkQuests(){ if (S.q.key!==winKey()||!Array.isArray(S.q.slots)||S.q.slots.length!==QSLOTS||S.q.slots.some(id=>!QD.some(q=>q.id===id))){ S.q=newQuests(); save(); } }
const bstat = id => { const d=B[id], m=lvMul(S.bs[id].lv); return { hp:Math.round(d.hp*m), dmg:Math.round(d.dmg*m) }; };

/* ================= 介面 ================= */
$$('#tabs button').forEach(b=>b.onclick=()=>{
  $$('#tabs button').forEach(x=>x.classList.toggle('on',x===b));
  $$('.tab').forEach(t=>t.hidden=t.id!==b.dataset.t);
  render();
});
/* 任務刷新倒數只寫 .questcd;技能冷卻狀態是 .cooling,兩者不可同名,否則會把技能鈕文字洗成時間數字 */
function tickCd(){ const L=winLeft(), t=Math.floor(L/60000)+':'+String(Math.floor(L/1000)%60).padStart(2,'0'); $$('.questcd').forEach(e=>e.textContent=t); }
function render(){ checkQuests(); renderTop(); renderLobby(); renderQuest(); renderShop(); renderChest(); tickCd(); }
function renderTop(){
  $('#coins').textContent='🪙 '+S.coins; $('#gems').textContent='💎 '+S.gems;
  $('#pname').textContent='👤 '+(S.name||'未命名');
}
const statsHtml = (d,lv)=>{ const m=lvMul(lv), dm=d.s1t==='hammer'?Math.round(HAMMER_DMG*m):Math.round(d.dmg*m); return `<div class="stats"><div>🎭 ${d.role}</div><div>⚔️ 技能一 ${d.s1t==='taunt'?'灼燒 '+BURN_DPS+'/秒 × '+BURN_DUR+' 秒':dm+(d.sh*d.bn>1?' × '+d.sh*d.bn+' 顆':'')}</div><div>${d.s1t==='hammer'?'⏱️ 鐵鎚回手後冷卻 '+HAMMER_CD+' 秒':'⏱️ 技能一冷卻 '+d.cd+' 秒'}</div><div>⏱️ 技能二冷卻 ${d.s2cd} 秒</div><div>❤️ 生命 ${Math.round(d.hp*m)}</div><div>👟 速度 ${Math.round(d.spd*0.85)}</div><div>🎯 射程 ${d.rg}</div></div>`; };
const skillBoxes = (d,lv)=>{ const s=skillDesc(d,lv); return `<div class="skillbox"><b>🔵 技能一:${d.s1}</b>(${d.s1t==='hammer'?'鐵鎚回手後冷卻 '+HAMMER_CD+' 秒':'冷卻 '+d.cd+' 秒'})<br>${s.s1}</div><div class="skillbox"><b>🟣 技能二:${d.s2}</b>(冷卻 ${d.s2cd} 秒)<br>${s.s2}</div><div class="skillbox ult"><b>🌟 大招:${d.sun}</b><br>${s.ult}<br><small>充能:每造成 4500 點傷害充滿一次;數字為 Lv.${lv} 數值。沒有普攻,技能就是你的全部火力。</small></div>`; };
function renderLobby(){
  let bn=document.getElementById('debugBanner');
  if(!bn){ bn=document.createElement('div'); bn.id='debugBanner';
    bn.style.cssText='margin:0 0 10px;padding:9px 12px;background:#5a3a00;border:3px solid #ffc83a;border-radius:8px;color:#ffe9a3;font-weight:900;text-align:center';
    $('#grid').before(bn); }
  bn.hidden=!DEBUG_UNLOCK_ALL;
  if(DEBUG_UNLOCK_ALL) bn.textContent=DEBUG_UNLOCK_ALL===true?'🛠️ 偵錯模式:全角色解鎖(暫時,不影響存檔原本解鎖紀錄)':'🛠️ 偵錯模式:指定角色解鎖(暫時,不影響存檔原本解鎖紀錄)';
  $('#grid').innerHTML=B.map((d,i)=>{ const un=isUnlocked(i); return `<button type="button" class="card ${i===S.sel?'sel':''} ${un?'':'locked'}" data-i="${i}"><span class="em">${d.i}</span>${d.n}<br><small>${un?'Lv.'+S.bs[i].lv+' · ⭐'+S.bs[i].xp+(DEBUG_UNLOCK_ALL&&!S.own.includes(i)?' · 偵錯解鎖':''):'🔒 未解鎖'}</small></button>`; }).join('');
  $$('#grid .card').forEach(c=>c.onclick=()=>{ S.sel=+c.dataset.i; save(); renderLobby(); });
  const i=S.sel, d=B[i], b=S.bs[i];
  $('#play').disabled=!isUnlocked(i);
  if (!isUnlocked(i)) { $('#detail').innerHTML=`<h3>🔒 ${d.i} ${d.n}</h3><small style="color:var(--dim)">(以 Lv.1 數值顯示)</small>${statsHtml(d,1)}${skillBoxes(d,1)}<div>尚未加入聯盟。開戰利品箱抽到這名角色的經驗值卡,即可解鎖並獲得 2 點經驗!</div>`; return; }
  const maxed=b.lv>=MAXLV, needXp=maxed?0:XP_REQ(b.lv), needCoin=maxed?0:COIN_REQ(b.lv);
  const lackXp=maxed?0:Math.max(0,needXp-b.xp), lackCoin=maxed?0:Math.max(0,needCoin-S.coins);
  const canXp=!maxed&&!lackXp, canCoin=!maxed&&!lackCoin; // 二選一:任一種足夠就能用那種升級
  const lackTxt=maxed?'已達最高等級':
    canXp&&canCoin?'經驗與金幣都夠,選一種升級即可':
    canXp?'經驗足夠,可以用經驗值升級(金幣還缺 🪙'+lackCoin+')':
    canCoin?'金幣足夠,可以用金幣升級(經驗還缺 ⭐'+lackXp+' 點)':
    '兩種都不足:經驗還缺 ⭐'+lackXp+' 點、金幣還缺 🪙'+lackCoin;
  $('#detail').innerHTML=`
    <h3>${d.i} ${d.n} <small>Lv.${b.lv}/${MAXLV}${DEBUG_UNLOCK_ALL&&!S.own.includes(i)?' · 🛠️ 偵錯解鎖':''}</small></h3>
    ${statsHtml(d,b.lv)}${skillBoxes(d,b.lv)}
    <div><b>⭐ ${d.n}專屬經驗值:${b.xp}${maxed?'':' / '+needXp}</b> <small style="color:var(--dim)">${maxed?'已滿級':'(升到 Lv.'+(b.lv+1)+' 二選一:⭐'+needXp+' 點經驗 或 🪙'+needCoin+' 金幣;每級費用乘 2)'}</small>
      <div class="xpbar"><i style="width:${maxed?100:clamp(b.xp/needXp,0,1)*100}%"></i></div></div>
    <div class="row">
      <button class="btn" id="upXp" style="flex:1 1 150px" ${canXp?'':'disabled'}>${maxed?'已達 '+MAXLV+' 級':'用經驗值升級(⭐'+needXp+' 點)'}${!maxed&&lackXp?'<small style="display:block;font-weight:800">還缺 ⭐'+lackXp+' 點</small>':''}</button>
      <button class="btn" id="upCoin" style="flex:1 1 150px" ${canCoin?'':'disabled'}>${maxed?'已達 '+MAXLV+' 級':'用金幣升級(🪙'+needCoin+' 金幣)'}${!maxed&&lackCoin?'<small style="display:block;font-weight:800">還缺 🪙'+lackCoin+' 金幣</small>':''}</button>
    </div>
    <small style="color:var(--dim)">${lackTxt}。升級二選一:只扣你選的那一種,另一種完全不動。經驗值每名角色分開累積(開箱/任務取得),與金幣分開;升級提升生命與技能傷害。</small>`;
  $('#upXp').onclick=()=>{ if(b.lv<MAXLV&&b.xp>=XP_REQ(b.lv)){ b.xp-=XP_REQ(b.lv); b.lv++; toast(d.n+' 升到 Lv.'+b.lv+'!(用經驗值)'); save(); render(); } };
  $('#upCoin').onclick=()=>{ if(b.lv<MAXLV&&S.coins>=COIN_REQ(b.lv)){ S.coins-=COIN_REQ(b.lv); b.lv++; toast(d.n+' 升到 Lv.'+b.lv+'!(用金幣)'); save(); render(); } };
}
/* ---------- 戰利品箱:CS 式轉動,但卡片沿波浪路徑跑(左邊上拱、右邊下沉),中央指標停點 ---------- */
function rollChestReward(){
  const rar=wpick(RAR.map(r=>r.w));
  if (Math.random()<.7){ // 70% 隨機一名角色的專屬經驗值
    const i=Math.floor(Math.random()*B.length);
    const unlock=!isUnlocked(i); // 偵錯關閉且未解鎖:這張卡解鎖角色並給 2 點經驗
    return { type:'xp', i, rar, unlock, amt:unlock?2:RAR[rar].xp };
  }
  return { type:'coin', rar, amt:RAR[rar].coin }; // 30% 金幣
}
function applyChestReward(r){ // 只在開箱當下入帳一次;動畫只是揭曉,關閉/重開都不會重複領或遺失
  if(r.type==='coin') S.coins+=r.amt;
  else { if(r.unlock&&!S.own.includes(r.i)) S.own.push(r.i); S.bs[r.i].xp+=r.amt; }
}
function chestCardHtml(r,win){
  const c=RAR[r.rar];
  const inner=r.type==='coin'
    ? `<span class="rem">🪙</span><b>金幣 +${r.amt}</b><small>升級/賞金商店</small>`
    : `<span class="rem">${B[r.i].i}</span><b>${r.unlock?'🔓 解鎖 ':''}${B[r.i].n}</b><small>⭐經驗 +${r.amt}</small>`;
  return `<div class="rcard${win?' win':''}" style="--rc:${c.c}"><span class="rar">${c.n}</span>${inner}</div>`;
}
function chestResultTxt(r){
  return r.type==='coin' ? `🪙 抽到【${RAR[r.rar].n}】金幣 +${r.amt}!`
    : r.unlock ? `🔓 抽到【${RAR[r.rar].n}】${B[r.i].i} ${B[r.i].n} 已解鎖,⭐經驗 +${r.amt}!`
    : `⭐ 抽到【${RAR[r.rar].n}】${B[r.i].i} ${B[r.i].n} 經驗 +${r.amt}!`;
}
function renderChest(){
  const n=S.chestN;
  $('[data-t=chest]').textContent='戰利品箱'+(n?` (${n})`:'');
  $('#chest').innerHTML=`<p style="color:var(--dim);margin-top:0">每場賞金戰結算都會掉 1 個戰利品箱。開啟後獎勵卡會沿<b>波浪路徑</b>快速滾動、逐漸減速,停在中央指標就是你的獎勵。獎池只有兩種:<b>70% 隨機一名角色的專屬經驗值</b>(普通 ⭐2 · 稀有 ⭐4 · 史詩 ⭐8 · 傳說 ⭐16;抽到未解鎖角色會直接解鎖並給 ⭐2)、<b>30% 金幣</b>(🪙80 / 160 / 320 / 640)。稀有度機率:普通 55% · 稀有 27% · 史詩 13% · 傳說 5%。${DEBUG_UNLOCK_ALL?'<b>偵錯全解鎖中:抽到的角色經驗照常入帳。</b>':''}</p>`+
    (n?`<div class="chests"><button type="button" class="chestcard" data-o="n" style="--c:#c9a227"><span class="em">🎁</span><b>戰利品箱 ×${n}</b><small>點擊開啟 · 波浪轉動</small></button></div>`
      :'<p>目前沒有戰利品箱,去打一場賞金戰吧!</p>');
  $$('[data-o]').forEach(e=>e.onclick=()=>openChest());
}
function openChest(){
  if(document.getElementById('cov')||S.chestN<=0) return;
  S.chestN--;
  const reward=rollChestReward();
  applyChestReward(reward); save(); // 獎勵先定案並只入帳一次
  const N=42, WIN_IDX=34, cards=[];
  for(let i=0;i<N;i++) cards.push(i===WIN_IDX?reward:rollChestReward());
  const ov=document.createElement('div'); ov.id='cov';
  ov.innerHTML=`<div class="cwrap wave"><div class="ctier">🎁 戰利品箱</div>
    <div class="ctrack"><div class="cmarker"></div>${cards.map((r,i)=>chestCardHtml(r,i===WIN_IDX)).join('')}</div>
    <div class="cresult" aria-live="polite">轉動中…</div>
    <div class="row" style="justify-content:center"><button class="btn" id="cskip">跳過</button>
    <button class="btn" id="cagain" hidden>再開一個</button><button class="btn" id="cok" hidden>收下</button></div></div>`;
  document.body.appendChild(ov);
  const q=x=>ov.querySelector(x), track=q('.ctrack'), els=[...ov.querySelectorAll('.rcard')];
  const cardW=els[0].offsetWidth||124, step=cardW+14, total=WIN_IDX*step, DUR=4500;
  let done=false, rafId=0; const t0=performance.now();
  const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  function place(offset){
    const tw=track.clientWidth, cx=tw/2, amp=Math.min(90,track.clientHeight*.27);
    els.forEach((el,i)=>{
      const x=cx+i*step-offset;
      if(x<-cardW||x>tw+cardW){ el.style.visibility='hidden'; return; }
      el.style.visibility='visible';
      const u=clamp((x-cx)/(tw/2),-1,1);
      const y=amp*Math.sin(u*Math.PI/2); // 左半邊往上拱(u<0,y<0)、右半邊往下沉(u>0,y>0)
      const rot=Math.atan(amp*(Math.PI/2)/(tw/2)*Math.cos(u*Math.PI/2))*180/Math.PI*.45; // 依波浪切線傾斜
      el.style.transform=`translate(${x-cardW/2}px,calc(-50% + ${y}px)) rotate(${rot}deg)`;
    });
  }
  function finishSpin(){
    if(done) return; done=true; cancelAnimationFrame(rafId);
    place(total);
    q('.cresult').textContent=chestResultTxt(reward);
    q('#cskip').hidden=true; q('#cok').hidden=false;
    const ag=q('#cagain'); ag.hidden=S.chestN<=0; ag.textContent='再開一個(剩 '+S.chestN+')';
    render();
  }
  function frame(now){
    const t=clamp((now-t0)/DUR,0,1), ease=1-Math.pow(1-t,4); // 快速滾動、逐漸減速約 4.5 秒
    place(total*ease);
    if(t<1&&!done) rafId=requestAnimationFrame(frame); else finishSpin();
  }
  place(0);
  if(reduced) finishSpin(); else rafId=requestAnimationFrame(frame);
  q('#cskip').onclick=finishSpin;
  q('#cok').onclick=()=>ov.remove();
  q('#cagain').onclick=()=>{ ov.remove(); openChest(); };
}

/* ---------- 任務 ---------- */
function renderQuest(){
  $('#quest').innerHTML=`<div class="list">`+S.q.slots.map(id=>QD.find(x=>x.id===id)).filter(Boolean).map(q=>{
    const p=Math.min(q.g,Math.floor(S.q.p[q.id]||0)), done=S.q.done[q.id];
    return `<div class="item"><div class="grow"><b>${q.t}</b> <small>${p}/${q.g}</small><div class="bar"><i style="width:${p/q.g*100}%"></i></div></div>
      <button class="btn" data-q="${q.id}" ${p<q.g||done?'disabled':''}>${done?'已領取':'領取 '+rwTxt(q.rw)}</button></div>`;
  }).join('')+`</div><p style="color:var(--dim)">任務<b>每小時</b>依當地日期與小時抽 4 個不同類型,整點全部刷新、進度重置(距離下次更新 <b class="questcd"></b>);沒領的獎勵會隨刷新消失,請盡快領取。獎勵的 ⭐經驗給<b>目前選取的角色</b>(${B[S.sel].i} ${B[S.sel].n})。</p>`;
  $$('[data-q]').forEach(b=>b.onclick=()=>{ const q=QD.find(x=>x.id===b.dataset.q); if(!q||S.q.done[q.id]||(S.q.p[q.id]||0)<q.g) return; S.q.done[q.id]=1; give(q.rw); save(); render(); toast('任務獎勵已領取:'+rwTxt(q.rw)); });
}
/* ---------- 賞金商店:永久賞金升級 ---------- */
function renderShop(){
  const cards=UPG.map(u=>{
    const lv=upLv(u.id), maxed=lv>=u.max, cost=maxed?0:u.cost[lv];
    const pips=Array.from({length:u.max},(_,k)=>`<span class="${k<lv?'':'off'}">●</span>`).join('');
    return `<div class="shopitem"><div class="em">${u.i}</div><b>${u.n} Lv.${lv}/${u.max}</b><div class="pips">${pips}</div>
      <small>${maxed?'已滿級':u.d(lv+1)}${lv?'<br>目前:'+u.d(lv):''}</small>
      <button class="btn" data-u="${u.id}" ${maxed||S.coins<cost?'disabled':''}>${maxed?'已滿級':'升級 🪙'+cost}</button></div>`;
  }).join('');
  $('#shop').innerHTML=`<p style="color:var(--dim);margin-top:0">賞金升級是<b>永久</b>的,買了就一直有效,效果逐級上升。金幣從賞金戰結算、開箱和「死亡回本」賺回來。</p>
    <div class="shopgrid">${cards}</div>
    <h3 style="margin:16px 0 8px">補給</h3>
    <div class="shopgrid">
      <div class="shopitem"><div class="em">🎁</div><b>戰利品箱 ×1</b><small>波浪轉動開箱:抽角色經驗值或金幣</small><button class="btn" data-buy="chest" ${S.gems<30?'disabled':''}>💎30</button></div>
      <div class="shopitem"><div class="em">🎁</div><b>戰利品箱 ×3</b><small>三連開,比較划算</small><button class="btn" data-buy="chest3" ${S.gems<80?'disabled':''}>💎80</button></div>
      <div class="shopitem"><div class="em">⭐</div><b>目前角色經驗 +8</b><small>給目前選取的角色(${B[S.sel].i} ${B[S.sel].n})</small><button class="btn" data-buy="xp" ${S.gems<45?'disabled':''}>💎45</button></div>
    </div>`;
  $$('[data-u]').forEach(b=>b.onclick=()=>{
    const u=UPG.find(x=>x.id===b.dataset.u), lv=upLv(u.id);
    if(lv>=u.max||S.coins<u.cost[lv]) return;
    S.coins-=u.cost[lv]; S.up[u.id]=lv+1; save(); render(); toast(`${u.n} 升到 Lv.${lv+1}:${u.d(lv+1)}`);
  });
  $$('[data-buy]').forEach(b=>b.onclick=()=>{
    const k=b.dataset.buy, price={chest:30,chest3:80,xp:45}[k];
    if(S.gems<price) return toast('寶石不足');
    S.gems-=price; if(k==='chest') S.chestN+=1; else if(k==='chest3') S.chestN+=3; else S.bs[S.sel].xp+=8;
    save(); render(); toast('購買完成');
  });
}

/* ================= 賞金戰 ================= */
const cv=$('#cv'), cx=cv.getContext('2d');
const W=1600, H=1000, CAM_Y=.42; let VW=1600, VH=1000, ZOOM=1.1; // 地圖 1600×1000
function fitCanvas(){ VW=cv.width=innerWidth; VH=cv.height=innerHeight; ZOOM=clamp(Math.min(VW,VH)/580,.8,1.25); }
addEventListener('resize',()=>{ if(G&&!$('#battle').hidden){ fitCanvas(); draw(); } });
let WALLS=[], BOXPOS=[]; // 大樓 / 金庫(中央大型金幣箱另外固定生成)
const SPAWN=[[120,120],[1480,120],[120,880],[1480,880],[800,110],[800,890]]; // 六名參賽者各自固定的出生/重生點,不洗牌
const CENTER={x:W/2,y:H/2};
const keys={}; const joy={x:0,y:0};
addEventListener('keydown',e=>{
  if(e.target.tagName==='INPUT') return;
  const k=e.key.toLowerCase(); keys[k]=1;
  if(!e.repeat&&G&&!G.over&&!G.P.dead){
    if(k==='j'||k===' ') autoFire(G.P,'atk');
    else if(k==='k') autoFire(G.P,'sk2');
    else if(k==='l') autoFire(G.P,'sup');
  }
});
addEventListener('keyup',e=>{ keys[e.key.toLowerCase()]=0; });
let G=null, raf=0;
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const dbl=()=>G.t<=DOUBLE_AT?2:1;

function mk(id,lv,isP,name,idx){
  const d=B[id], m=lvMul(lv), sp=SPAWN[idx], hp=d.hp*m;
  return { d,id,lv,m,isP,name,x:sp[0],y:sp[1],r:18,max:hp,hp,base:hp,
    spd:d.spd*0.85,
    scd:0, s2cd:0, vol:[], chg:0, ld:99, kills:0, deaths:0, streak:0, bounty:START_BOUNTY,
    dead:false, eliminated:false, deathPre:null, retainBounty:0, deathLost:0, zoneFx:0, rt:0, rev:0, hammerOut:false, rocketFury:0, wanted:false, tauntBy:null, tauntT:0, burnT:0, burnTick:0, burnBy:null, webRoot:0, webSlow:0, spawnShield:2,
    hold:0, inCenter:false, announced800:false,
    buf:{shield:0,speed:0,rage:0,dash:0,slow:0}, dx:0, dy:0, dashDmg:0, dh:new Set(), ai:{s:1,t:0}, face:0, idx };
}
function genArena(){ // 城市戰場:大樓(牆)+ 分散金庫;中央大型金幣箱固定在結算中圈正中央
  const R=(a,b)=>a+Math.random()*(b-a), WL=[], BX=[];
  const nearSp=(x,y,w,h,dd)=>SPAWN.some(q=>Math.hypot(q[0]-clamp(q[0],x,x+w),q[1]-clamp(q[1],y,y+h))<dd);
  const ov=(a,b,p)=>a[0]<b[0]+b[2]+p&&a[0]+a[2]+p>b[0]&&a[1]<b[1]+b[3]+p&&a[1]+a[3]+p>b[1];
  const nearCenter=(x,y,w,h,dd)=>Math.hypot(CENTER.x-clamp(CENTER.x,x,x+w),CENTER.y-clamp(CENTER.y,y,y+h))<dd;
  for(let n=0,t=0;n<16&&t<600;t++){
    const v=Math.random()<.5, w=v?R(50,76):R(110,220), h=v?R(110,220):R(50,76), q=[Math.round(R(50,W-50-w)),Math.round(R(50,H-50-h)),Math.round(w),Math.round(h)];
    if(nearSp(...q,140)||WL.some(o=>ov(q,o,76))||nearCenter(...q,CENTER_R+55)) continue; WL.push(q); n++;
  }
  for(let n=0,t=0;n<10&&t<600;t++){
    const x=Math.round(R(60,W-60)), y=Math.round(R(60,H-60)), q=[x-18,y-18,36,36];
    if(nearSp(...q,100)||WL.some(o=>ov(q,o,18))||Math.hypot(x-CENTER.x,y-CENTER.y)<CENTER_R+130||BX.some(o=>Math.hypot(o[0]-x,o[1]-y)<210)) continue; BX.push([x,y]); n++;
  }
  WALLS=WL; BOXPOS=BX; // SPAWN 固定不洗牌:每人永遠回到自己的重生點
}
const AI_NAMES=['土豪甲','富二代乙','房東丙','股東丁','包租婆戊'];
function startBattle(){
  if(!isUnlocked(S.sel)) return toast('這名英雄尚未加入聯盟');
  genArena();
  const b=S.bs[S.sel];
  const ents=[mk(S.sel,b.lv,true,S.name||'你',0)];
  const pool=shuf(B.map((_,i)=>i));
  for(let i=1;i<6;i++){
    const id=pool[i-1]!==undefined?pool[i-1]:Math.floor(Math.random()*B.length);
    ents.push(mk(id,b.lv,false,AI_NAMES[i-1],i));
  }
  G={ ents,P:ents[0],bul:[],fx:[],
      boxes:[{x:CENTER.x,y:CENTER.y,hp:6000,max:6000,s:34,big:true,dead:false,respawnT:0},
             ...BOXPOS.map(p=>({x:p[0],y:p[1],hp:2600,max:2600,s:18,dead:false}))],
      coins:[], t:MATCH_TIME,over:false,finished:false,winner:null,mode:null,
      dealt:0,healed:0,bountyEarned:0,wantedKills:0,recover:0,coinsPicked:0,reached800:false,holdTime:0,holdBest:0,boxBreaks:0,ultUses:0,survivedFinal:0,lockFx:null,
      aim:{atk:null,sk2:null,sup:null},last:performance.now(),msg:0,wantedId:-1,doubleWarned:false,leader800Idx:-1,final:false };
  joy.x=joy.y=0; for(const k in keys) keys[k]=0;
  $('#battle').hidden=false; $('#result').hidden=true; $('#msg').textContent=''; $('#earlySettle').hidden=true; hideLeader800(); fitCanvas();
  updateLabels(); try{draw();}catch(e){console.error(e);}
  say('賞金戰開始!達 $800 守中圈 10 秒結算;滿 90 秒無人結算進入決戰圈');
  cancelAnimationFrame(raf); G.last=performance.now(); raf=requestAnimationFrame(loop);
}
function updateLabels(){
  const d=G.P.d;
  $('#atk').innerHTML=`<span>${d.s1}<small></small></span>`;
  $('#sk2').innerHTML=`<span>${d.s2}<small></small></span>`;
  $('#sup').innerHTML=`<span>🌟${d.sun}<small></small></span><i id="supfill"></i>`;
  $('#atk').title='技能一:'+d.s1+'(輕點自動鎖定敵人/箱子;拖動手動瞄準)';
  $('#sk2').title='技能二:'+d.s2+'(輕點自動鎖定敵人/箱子;拖動手動瞄準)';
  $('#sup').title='大招:'+d.sun+'(充滿後輕點自動鎖定,或拖動手動瞄準)';
}
function nearest(e){ // 沒有隱身:所有敵人可見
  let best=null,bd=1e9;
  for(const o of G.ents) if(o!==e&&!o.dead){ const dd=Math.hypot(o.x-e.x,o.y-e.y); if(dd<bd){bd=dd;best=o;} }
  return best;
}
function rankOrder(){ // 全場名次唯一排序:戰鬥排行榜/死亡畫面/結算結果共用同一套;賞金高者在前,同賞金以擊倒數分高下,再同分以參賽順序(idx)定
  return [...G.ents].sort((a,b)=>b.bounty-a.bounty||b.kills-a.kills||a.idx-b.idx);
}
function playerRank(){ return rankOrder().indexOf(G.P)+1; } // 玩家目前名次(1..6)
function holderOf(except){ // 正在結算中圈守圈的人(守圈進度最高者)
  let best=null;
  for(const o of G.ents) if(o!==except&&!o.dead&&o.inCenter&&o.bounty>=SETTLE_BOUNTY&&o.hold>0&&(!best||o.hold>best.hold)) best=o;
  return best;
}
function chooseTarget(e){ // AI 選目標:被嘲笑且小渙熊在附近才優先轉火(溫和拉仇恨,不全場集火) > 正在守圈者(優先阻止) > 通緝目標 > 最近
  if(e.tauntT>0&&e.tauntBy&&!e.tauntBy.dead&&Math.hypot(e.tauntBy.x-e.x,e.tauntBy.y-e.y)<560) return e.tauntBy;
  const hold=holderOf(e); if(hold) return hold;
  const w=G.ents.find(o=>o!==e&&!o.dead&&o.wanted);
  const near=nearest(e);
  if(w&&(!near||Math.hypot(w.x-e.x,w.y-e.y)<900)) return w;
  return near;
}
function nearestBox(e){ let b=null,bd=1e9; for(const o of G.boxes){ if(o.dead) continue; const dd=Math.hypot(o.x-e.x,o.y-e.y); if(dd<bd){bd=dd;b=o;} } return b; }
function damageBox(bx,dmg,src){ if(!bx||bx.dead) return; bx.hp-=dmg; if(bx.hp>0) return; bx.dead=true; if(src&&src.isP) G.boxBreaks++; if(bx.big){ bx.respawnT=25; dropCoins(bx.x,bx.y,6,95); say('💰 中央金幣箱被打破!掉出 6 枚賞金幣,25 秒後重生'); } else dropCoins(bx.x,bx.y,2); }
const hitWall=(x,y,r)=>WALLS.some(w=>{ const nx=clamp(x,w[0],w[0]+w[2]),ny=clamp(y,w[1],w[1]+w[3]); return (x-nx)**2+(y-ny)**2<r*r; });
function pushOut(e){
  for(const w of WALLS){
    const nx=clamp(e.x,w[0],w[0]+w[2]), ny=clamp(e.y,w[1],w[1]+w[3]), dx=e.x-nx, dy=e.y-ny, dd=Math.hypot(dx,dy);
    if(dd>=e.r) continue;
    if(dd>.001){ e.x+=dx/dd*(e.r-dd); e.y+=dy/dd*(e.r-dd); continue; }
    const l=e.x-w[0], rt=w[0]+w[2]-e.x, t=e.y-w[1], bt=w[1]+w[3]-e.y, m=Math.min(l,rt,t,bt);
    if(m===l) e.x=w[0]-e.r; else if(m===rt) e.x=w[0]+w[2]+e.r; else if(m===t) e.y=w[1]-e.r; else e.y=w[1]+w[3]+e.r;
  }
}
const touch=(e,w,pad)=>Math.hypot(e.x-clamp(e.x,w[0],w[0]+w[2]),e.y-clamp(e.y,w[1],w[1]+w[3]))<e.r+pad;
function move(e,mx,my,dt){
  if(e.webRoot>0) return; // 被蛛網定住:完全不能移動,衝刺/盪蛛絲/跳躍等位移也動不了(技能本身仍可施放反擊)
  let vx,vy;
  if(e.buf.dash>0){ vx=e.dx*720; vy=e.dy*720; }
  else{
    const l=Math.hypot(mx,my); if(!l) return;
    const sp=e.spd*(e.buf.speed>0?1.4:1)*((e.buf.slow>0||e.webSlow>0)?WEB_SLOW_MUL:1), mag=Math.min(1,l); // 緩速 45%:移速×0.55,多種緩速同時存在也只算一次不疊加
    vx=mx/l*sp*mag; vy=my/l*sp*mag; e.face=Math.atan2(vy,vx);
  }
  const n=Math.ceil(Math.hypot(vx,vy)*dt/6)||1;
  for(let i=0;i<n;i++){
    e.x=clamp(e.x+vx*dt/n,e.r,W-e.r); e.y=clamp(e.y+vy*dt/n,e.r,H-e.r);
    if(e.buf.dash>0&&e.d.su==='dash'&&e.dashingUlt){ // 黑貓俠大招撞毀大樓
      const hw=WALLS.filter(w=>touch(e,w,2));
      if(hw.length){ WALLS=WALLS.filter(w=>!hw.includes(w)); G.fx.push({x:e.x,y:e.y-26,t:'💥',c:'#fff',l:.6}); }
    }
    pushOut(e); pushOut(e);
  }
}
/* 傷害:基礎 ×狂暴 ×通緝(+5%)/通緝獵手/通緝護甲 ×爆擊 ×護盾(嘲笑灼燒走固定小傷害,不吃這些倍率) */
function dealDamage(src,t,base){
  if(t.dead) return;
  let d=base*(src.buf.rage>0?1.3:1);
  if(t.wanted) d*=1.05; // 通緝目標受到傷害 +5%
  if(src.isP&&t.wanted) d*=1+upLv('hunter')*.04;
  if(t.isP&&t.wanted) d*=1-upLv('armor')*.02;
  const dist=Math.hypot(t.x-src.x,t.y-src.y);
  const meleeCrit=src.d.rg<=280&&dist<100;
  const crit=meleeCrit||Math.random()<.1;
  if(crit) d*=meleeCrit?1.5:1.5;
  if(t.buf.shield>0) d*=.5;
  if(t.spawnShield>0) d=0;
  d=Math.round(d); t.hp-=d; t.ld=0; t.rev=1;
  if(src.isP) G.dealt+=d;
  src.chg=Math.min(1,src.chg+d/4500);
  if(d>0) G.fx.push({x:t.x,y:t.y-20,t:(crit?'暴擊 ':'')+d,c:t.isP?'#ff6b6b':crit?'#ffe46b':'#fff',l:.8});
  if(t.hp<=0&&!t.dead) eliminate(t,src);
}
function heal(e,v){
  if(e.dead) return;
  v=Math.min(v,e.max-e.hp); if(v<=0) return; e.hp+=v;
  if(!e.isP) return; G.healed+=v; e.hacc=(e.hacc||0)+v;
  if(v>=e.max*.08||(e.hlast===undefined||e.hlast-G.t>=1.5)&&e.hacc>=20){ G.fx.push({x:e.x,y:e.y-34,t:'+'+Math.round(e.hacc),c:'#6dff7a',l:.9}); e.hacc=0; e.hlast=G.t; }
}
function eliminate(t,src,opts){ // 90 秒前死亡:賞金先保留待選擇(立即結算全額保留 / 復活清零,保險保留一部分);決戰死亡:直接淘汰不能復活,賞金保留計排名
  opts=opts||{};
  const pre=t.bounty, wasWanted=t.wanted, wasHolding=t.hold>0;
  t.dead=true; t.deaths++; t.hp=0; t.tauntT=0; t.tauntBy=null; t.burnT=0; t.burnBy=null; t.webRoot=0; t.webSlow=0; t.rocketFury=0; t.deathPre=pre; // 死亡清除蛛網定住/緩速
  t.eliminated=!!G.final; t.rt=G.final?0:3;
  if(t.hammerOut){ t.hammerOut=false; t.scd=HAMMER_CD; for(const b of G.bul) if(b.kind==='hammer'&&b.o===t) b.life=-1; } // 主人死亡:鐵鎚消失,解除飛行狀態並給 1.6 秒冷卻
  t.hold=0; t.inCenter=false; // 死亡:守圈進度歸零
  if(wasHolding) say('🛑 '+t.name+' 守圈被打斷!守圈進度歸零');
  t.retainBounty=G.final?pre:Math.floor(pre*(t.isP?upLv('insurance')*.05:0)); // AI 無保險,復活清 0;玩家保險 5%/級最高 25%
  t.deathLost=G.final?0:pre-t.retainBounty;
  dropCoins(t.x,t.y,2);
  const aliveN=G.ents.filter(e=>!e.dead).length;
  let gain=0;
  if(src&&src!==t){
    src.kills++; src.streak++;
    gain=100+pre*.3+(wasWanted?150:0); // 擊殺收益以死者死亡前賞金計算
    gain*=1+(src.streak-1)*.1;
    if(src.isP) gain*=1+upLv('bounty')*.1+(src.streak-1)*upLv('streak')*.05;
    gain=Math.round(gain*dbl());
    src.bounty+=gain;
    G.fx.push({x:src.x,y:src.y-46,t:'💰賞金 +'+gain,c:'#ffc83a',l:1.3});
    if(src.isP) { G.bountyEarned+=gain; if(wasWanted) G.wantedKills++; }
  }
  if(t.isP){
    if(G.final) say((opts.zone?'⭕ 你在決戰圈外被淘汰,不能復活!':'☠️ 你已被淘汰,不能復活!')+(pre>=EARLY_SETTLE_MIN?'可立即結算或觀戰到結束':'賞金未滿 $'+EARLY_SETTLE_MIN+' 不能結算,只能觀戰到結束'));
    else say(pre>=EARLY_SETTLE_MIN?'你被擊倒!立即結算保留賞金 $'+pre+',或等復活賞金清 0'+(t.retainBounty?' (保險保留 $'+t.retainBounty+')':'')
      :'你被擊倒!賞金 $'+pre+' 未滿 $'+EARLY_SETTLE_MIN+' 不能結算,等復活賞金清 0'+(t.retainBounty?' (保險保留 $'+t.retainBounty+')':''));
  }
  else if(G.final) say('☠️ '+t.name+' 已淘汰!場上剩 '+aliveN+' 人');
  else if(src&&src.isP) say((wasWanted?'🎯 擊倒通緝目標 ':'擊倒 ')+t.name+'!賞金 +'+gain+(src.streak>=2?' · '+src.streak+' 連殺🔥':''));
  else if(wasWanted) say((src?src.name:'')+' 擊倒了通緝目標 '+t.name+'!');
  t.streak=0;
  computeWanted(true);
  if(G.final) checkLastSurvivor();
}
function zoneRadius(){ // 決戰安全圈半徑:啟動後 60 秒 950→150,之後到 180 秒再縮到 80
  if(!G||!G.final) return ZONE_R0;
  const p=clamp((MATCH_TIME-FINAL_AT)-G.t,0,MATCH_TIME-FINAL_AT); // 決戰已進行秒數 0..90
  return p<=60 ? ZONE_R0-(ZONE_R0-ZONE_R1)*(p/60) : ZONE_R1-(ZONE_R1-ZONE_R2)*((p-60)/30);
}
function checkLastSurvivor(){ // 決戰只剩 1 名存活者:立即結算奪冠(不要求 $800)
  if(!G||G.over||!G.final) return;
  const alive=G.ents.filter(e=>!e.dead);
  if(alive.length===1) finish('last',alive[0]);
  else if(alive.length===0) finish('time');
}
function startFinal(){ // 滿 90 秒無人完成結算:決戰圈啟動,取消重生、開始刷圈;正在等復活者直接淘汰
  if(!G||G.final||G.over) return;
  G.final=true; if(!G.P.dead) G.survivedFinal=1;
  for(const e of G.ents) if(e.dead&&!e.eliminated){ e.eliminated=true; e.rt=0; e.retainBounty=e.deathPre!==null?e.deathPre:e.bounty; e.deathLost=0; }
  say('⭕ 決戰圈啟動!取消重生,死亡即淘汰,安全圈開始縮小!');
  G.msg=3.5;
  G.fx.push({x:CENTER.x,y:CENTER.y-190,t:'⭕ 決戰圈!',c:'#ff8fa0',l:2});
  computeWanted(false);
  checkLastSurvivor();
}
function computeWanted(announce){ // 通緝只看存活者:死亡待清零/已淘汰者的賞金不佔通緝
  let lead=null;
  for(const e of G.ents) if(!e.dead&&(!lead||e.bounty>lead.bounty)) lead=e;
  const isWanted=lead&&lead.bounty>START_BOUNTY;
  for(const e of G.ents) e.wanted=isWanted&&e===lead;
  const id=isWanted?lead.idx:-1;
  if(announce&&id!==G.wantedId&&isWanted){
    say(lead.isP?'👑 你成為全場通緝目標!受傷 +5%,位置公開':'👑 '+lead.name+' 成為通緝目標(賞金 '+lead.bounty+')!');
  }
  G.wantedId=id;
}
function dropCoins(x,y,n,spread){ for(let i=0;i<n;i++){ const a=Math.random()*7, dd=12+Math.random()*(spread||38); G.coins.push({x:clamp(x+Math.cos(a)*dd,14,W-14),y:clamp(y+Math.sin(a)*dd,14,H-14)}); } }
function say(t){ $('#msg').textContent=t; G.msg=2; }
/* 賞金第一名達 $800:中央漸現橫幅(角色圖示/角色名/參賽者名字/賞金),純視覺、無語音,不擋操作 */
function hideLeader800(){ const el=$('#leader800'); el.classList.remove('show'); el.setAttribute('aria-hidden','true'); }
function showLeader800(e){
  const el=$('#leader800');
  el.style.setProperty('--lc',e.d.c);
  el.querySelector('.l8-kicker').textContent=e.isP?'👑 你是賞金第一名,突破 $'+SETTLE_BOUNTY+'!':'👑 賞金第一名突破 $'+SETTLE_BOUNTY;
  el.querySelector('.l8-icon').textContent=e.d.i;
  el.querySelector('.l8-char').textContent=e.d.n;
  el.querySelector('.l8-player').textContent=e.isP?e.name+'(你)':e.name;
  el.querySelector('.l8-bounty').textContent='💰 $'+e.bounty;
  el.querySelector('.l8-hint').textContent=e.isP
    ?'快前往中央中圈,守滿 '+SETTLE_HOLD+' 秒完成結算奪冠!'
    :'他正前往中央中圈,守滿 '+SETTLE_HOLD+' 秒就會結算奪冠 — 快去阻止!';
  el.setAttribute('aria-hidden','false');
  el.classList.remove('show'); void el.offsetWidth; el.classList.add('show'); // 重啟漸現動畫(換第一名時也適用)
}
$('#leader800').addEventListener('animationend',hideLeader800);
function checkLeader800(){ // 每幀檢查:同一名第一名持續 ≥$800 只顯示一次;換第一名(也 ≥$800)顯示新的;全員跌回 $800 以下重置
  if(!G||G.over) return;
  let lead=null;
  for(const e of G.ents) if(!e.dead&&(!lead||e.bounty>lead.bounty)) lead=e; // 只看存活第一名:死亡清零/淘汰後橫幅正確重置或換人
  const idx=lead&&lead.bounty>=SETTLE_BOUNTY?lead.idx:-1;
  if(idx===G.leader800Idx) return;
  G.leader800Idx=idx;
  if(idx>=0) showLeader800(lead);
}
function bullet(e,a,dmg,o={}){
  const bs=o.bs||e.d.bs;
  G.bul.push({ x:e.x,y:e.y,vx:Math.cos(a)*bs,vy:Math.sin(a)*bs,bs,dmg,life:o.ret?999:(o.rg||e.d.rg)/bs,maxLife:(o.rg||e.d.rg)/bs,age:0,
    pi:o.pi!==undefined?o.pi:e.d.pi,r:o.r||6,o:e,hit:new Set(),c:o.c||e.d.c,gh:o.gh,kind:o.kind||e.d.s1t,
    ret:o.ret||false,returned:false,bounces:o.bounces||0,ultWeb:o.ultWeb||false });
}
const tot=e=>e.d.dmg*e.d.sh*e.d.bn*e.m;
function volley(e,a){
  const n=e.d.sh;
  for(let i=0;i<n;i++) bullet(e,a+(n>1?(i-(n-1)/2)*e.d.spr:0)+(e.d.bn>1?(Math.random()-.5)*.08:0),e.d.dmg*e.m);
}
function finishHammer(e){ // 鐵鎚回手(或異常消失)的那一刻才開始 1.6 秒冷卻
  if(!e||!e.hammerOut) return;
  e.hammerOut=false; e.scd=HAMMER_CD;
  if(e.isP&&G) G.fx.push({x:e.x,y:e.y-52,t:'🔨 鐵鎚回手 · '+HAMMER_CD+' 秒後可再丟',c:'#d8a7ff',l:.8});
}
/* 技能一:沒有普攻,這就是主要火力,各自冷卻 */
function skill1(e,a){
  if(e.scd>0||e.dead) return;
  if(e.d.s1t==='hammer'&&e.hammerOut) return; // 鐵鎚飛行中不能再丟
  e.scd=e.d.s1t==='hammer'?0:e.d.cd; e.rev=1; e.face=a; // 鐵鎚冷卻等回手才起算
  const dm=e.d.dmg*e.m;
  switch(e.d.s1t){
    case 'hammer': e.hammerOut=true; bullet(e,a,HAMMER_DMG*e.m,{kind:'hammer',r:11,ret:true,pi:1,gh:1,rg:e.d.rg}); // 穿透所有敵人(命中不消失),去程/回程各打一次
      G.fx.push({x:e.x,y:e.y-30,t:'🔨 鐵鎚!',c:'#d8a7ff',l:.7}); break; // break 不可寫在註解後,否則 fallthrough 到嘲笑附帶範圍傷害
    case 'taunt': doTaunt(e,e.d.rg,3.5); break;
    case 'slam': {
      G.fx.push({x:e.x+Math.cos(a)*70,y:e.y+Math.sin(a)*70,t:'💥',c:'#7dff8a',l:.6});
      for(const o of G.ents){ if(o===e||o.dead) continue; const dd=Math.hypot(o.x-e.x,o.y-e.y);
        let da=Math.abs(((Math.atan2(o.y-e.y,o.x-e.x)-a+Math.PI*3)%(Math.PI*2))-Math.PI);
        if(dd<e.d.rg+o.r&&da<1.15){ dealDamage(e,o,dm); if(!(o.webRoot>0)){ o.x=clamp(o.x+Math.cos(a)*46,o.r,W-o.r); o.y=clamp(o.y+Math.sin(a)*46,o.r,H-o.r); pushOut(o); } } } // 被定住者不被擊退推動
      for(const bx of G.boxes) if(!bx.dead&&Math.hypot(bx.x-e.x,bx.y-e.y)<e.d.rg+bx.s) damageBox(bx,dm,e);
      break; }
    case 'clawdash': e.buf.dash=.3; e.dx=Math.cos(a); e.dy=Math.sin(a); e.dashDmg=dm; e.dh=new Set(); e.dashingUlt=false; break;
    case 'shieldthrow': bullet(e,a,dm,{kind:'shield',r:10,pi:1,bounces:2}); break;
    case 'lightning': bullet(e,a,dm,{kind:'lightning',r:7,c:'#ffe46b'}); break;
    case 'web': for(let i=0;i<e.d.bn;i++) e.vol.push({t:i*e.d.bi/1000,a}); break;
    default: for(let i=0;i<e.d.bn;i++) e.vol.push({t:i*e.d.bi/1000,a}); // burst / arrow / magic
  }
}
function doTaunt(e,radius,dur){ // 嘲笑:無瞬間傷害,命中敵人掛仇恨灼燒(每秒 60、3 秒、每 0.5 秒跳 30,總計 180;刷新不疊加)+溫和拉仇恨
  let pulled=0;
  G.fx.push({x:e.x,y:e.y-38,t:'😂 嘲笑!來打我啊!',c:'#ffc83a',l:1.2});
  for(const o of G.ents){
    if(o===e||o.dead||Math.hypot(o.x-e.x,o.y-e.y)>radius) continue;
    pulled++; o.tauntBy=e; o.tauntT=dur;
    if(o.burnT<=0) o.burnTick=BURN_TICK; // 首次掛上:0.5 秒後跳第一下;已在燒只刷新時間,跳傷節奏不變、不疊加
    o.burnT=BURN_DUR; o.burnBy=e;
    G.fx.push({x:o.x,y:o.y-40,t:'🔥仇恨灼燒',c:'#ff8a3c',l:1});
    if(o.isP) say('😂 你被'+e.name+'嘲笑了!🔥仇恨灼燒:每秒 '+BURN_DPS+' 傷害,持續 '+BURN_DUR+' 秒');
  }
  return pulled;
}
function burnDamage(src,t){ // 灼燒每跳固定小傷害,不吃爆擊/仇恨/通緝倍率;擊殺賞金歸屬照一般擊殺(eliminate 以 src 計)
  if(t.dead) return;
  const d=BURN_DPS*BURN_TICK;
  t.hp-=d; t.ld=0; t.rev=1;
  if(src&&src.isP) G.dealt+=d;
  if(src) src.chg=Math.min(1,src.chg+d/4500);
  G.fx.push({x:t.x,y:t.y-24,t:'🔥'+d,c:'#ff8a3c',l:.7});
  if(t.hp<=0&&!t.dead) eliminate(t,src);
}
function applyWebUlt(src,t){ // 蜘蛛阿弟大招命中:先定住 1.0 秒,定住結束後緩速 45% 2.0 秒;重複命中刷新兩段時間,緩速幅度不疊加
  if(t.dead) return;
  t.webRoot=WEB_ROOT_DUR; t.webSlow=WEB_SLOW_DUR; // webSlow 在定住期間不倒數(update 先扣 webRoot),定住結束才開始緩速計時
  G.fx.push({x:t.x,y:t.y-40,t:'🕸️ 定住!',c:'#ffffff',l:1});
  if(t.isP) say('🕸️ 你被'+src.name+'的蛛網定住了!'+WEB_ROOT_DUR.toFixed(1)+' 秒不能移動,之後緩速 45% '+WEB_SLOW_DUR.toFixed(1)+' 秒(技能仍可施放)');
}
/* 技能二 */
function skill2(e,a){
  if(e.s2cd>0||e.dead) return;
  e.s2cd=(e.d.s2t==='rocket'&&e.rocketFury>0)?.5:e.d.s2cd; e.rev=1; e.face=a; // 火箭狂暴期間:放完只等 0.5 秒
  const dm=e.d.dmg*e.m, t=tot(e);
  G.fx.push({x:e.x,y:e.y-34,t:e.d.s2+'!',c:'#7fb2ff',l:.9});
  switch(e.d.s2t){
    case 'barrier': e.buf.shield=4; heal(e,e.max*.2); break;
    case 'rocket': for(let i=0;i<5;i++) bullet(e,a+(i-2)*.17,dm*.9,{kind:'rocket',r:7,c:'#ffb020'}); break;
    case 'leap': e.buf.dash=.34; e.dx=Math.cos(a); e.dy=Math.sin(a); e.dashDmg=dm*1.1; e.dh=new Set(); e.dashingUlt=false; break;
    case 'missiles': for(let i=0;i<5;i++) bullet(e,a+(i-2)*.17,dm*1.6,{kind:'rocket',r:7,c:'#ff7b7b'}); break;
    case 'guard': e.buf.shield=3; e.buf.speed=3; break;
    case 'charge': e.buf.rage=4; e.buf.speed=3; break;
    case 'arrowrain': for(let i=0;i<5;i++) bullet(e,a+(i-2)*.15,dm*.45,{kind:'arrow',pi:1}); break;
    case 'swing': e.buf.dash=.36; e.dx=Math.cos(a); e.dy=Math.sin(a); e.dashDmg=0; e.dh=new Set(); e.dashingUlt=false; e.buf.speed=2; break;
    case 'rewind': heal(e,e.max*.45); break;
    case 'vibranium': e.buf.shield=3; e.buf.speed=3; break;
  }
}
/* 大招 */
function superAtk(e,a){
  if(e.chg<1||e.dead) return; e.chg=0; e.rev=1; e.face=a; if(e.isP) G.ultUses++;
  const dm=tot(e);
  G.fx.push({x:e.x,y:e.y-40,t:'🌟 '+e.d.sun+'!',c:'#ffe46b',l:1.3});
  switch(e.d.su){
    case 'snap':
      for(const o of G.ents) if(o!==e&&!o.dead){ o.buf.slow=Math.max(o.buf.slow,2); dealDamage(e,o,dm*1.1); }
      if(e.isP) say('🫰 滅建國打了一個響指!');
      break;
    case 'ring':
      if(e.d.n==='小渙熊'){ doTaunt(e,330,4); e.rocketFury=5; e.s2cd=0; // 立即刷新火箭,進入 5 秒火箭狂暴
        G.fx.push({x:e.x,y:e.y-58,t:'🚀 火箭狂暴 5 秒!火箭冷卻 0.5 秒',c:'#ffb020',l:1.4});
        if(e.isP) say('🚀 火箭狂暴 5 秒!廢鐵火箭炮已刷新,期間冷卻只有 0.5 秒'); }
      for(let i=0;i<12;i++) bullet(e,i/12*Math.PI*2,dm*(e.d.n==='小渙熊'?.55:.35),{kind:e.d.n==='小渙熊'?'rocket':'lightning',rg:380});
      break;
    case 'bigslam':
      for(const o of G.ents){ if(o===e||o.dead) continue; const dd=Math.hypot(o.x-e.x,o.y-e.y);
        if(dd<270){ const aa=Math.atan2(o.y-e.y,o.x-e.x); dealDamage(e,o,dm*1.6); if(!(o.webRoot>0)){ o.x=clamp(o.x+Math.cos(aa)*90,o.r,W-o.r); o.y=clamp(o.y+Math.sin(aa)*90,o.r,H-o.r); pushOut(o); } } } // 被定住者不被震飛
      G.fx.push({x:e.x,y:e.y-10,t:'💥💥💥',c:'#7dff8a',l:1});
      break;
    case 'barrage': for(let i=0;i<16;i++) bullet(e,i/16*Math.PI*2,dm*.3,{kind:'rocket',r:7,rg:420}); break;
    case 'shield': e.buf.shield=4; heal(e,e.max*.3); break;
    case 'big': bullet(e,a,dm*2.2,{kind:'arrow',pi:1,r:12,rg:e.d.rg*1.3,gh:1,c:'#ffe46b'}); break;
    case 'fan': for(let i=0;i<7;i++) bullet(e,a+(i-3)*.16,dm*.35,{kind:'web',ultWeb:true}); break; // 大招蛛網:命中定住 1.0 秒→緩速 45% 2.0 秒(傷害不變)
    case 'heal': heal(e,e.max*.7); e.buf.shield=3; break;
    case 'dash': e.buf.dash=.4; e.dx=Math.cos(a); e.dy=Math.sin(a); e.dashDmg=dm*1.3; e.dh=new Set(); e.dashingUlt=true; break;
  }
}
function autoLockTarget(e,key){ // 點擊自動鎖定:技能射程內最近的存活敵人優先,沒有敵人才鎖最近的箱子,都沒有朝目前面向
  const range=key==='sup'?e.d.rg*1.2:e.d.rg;
  let best=null,bd=1e9;
  for(const o of G.ents) if(o!==e&&!o.dead){ const dd=Math.hypot(o.x-e.x,o.y-e.y); if(dd<=range+o.r&&dd<bd){bd=dd;best=o;} }
  if(best) return {t:best,kind:'enemy'};
  best=null; bd=1e9;
  for(const bx of G.boxes) if(!bx.dead){ const dd=Math.hypot(bx.x-e.x,bx.y-e.y); if(dd<=range+bx.s&&dd<bd){bd=dd;best=bx;} }
  if(best) return {t:best,kind:'box'};
  return null;
}
function skillReady(e,key){
  if(e.dead) return false;
  if(key==='atk') return e.scd<=0&&!e.hammerOut;
  if(key==='sk2') return e.s2cd<=0;
  return e.chg>=1;
}
function autoFire(e,key){ // 點擊(不拖動)/快捷鍵:自動鎖定施放;冷卻中或大招未滿不施放
  if(!G||G.over||e.dead||!skillReady(e,key)) return;
  const lock=autoLockTarget(e,key);
  let a=e.face;
  if(lock) a=Math.atan2(lock.t.y-e.y,lock.t.x-e.x);
  if(e.isP&&lock) G.lockFx={x:lock.t.x,y:lock.t.y,kind:lock.kind,t:.5}; // 施放瞬間的鎖定標記
  if(key==='atk') skill1(e,a); else if(key==='sk2') skill2(e,a); else superAtk(e,a);
}
/* ---- AI ---- */
function wallAhead(e,mx,my,dist=54){
  const l=Math.hypot(mx,my); if(!l) return false;
  const nx=mx/l, ny=my/l;
  for(let s=14;s<=dist;s+=14) if(hitWall(e.x+nx*s,e.y+ny*s,e.r+3)) return true;
  return false;
}
function steerAroundWalls(e,mx,my){
  const l=Math.hypot(mx,my); if(!l) return [0,0];
  if(!wallAhead(e,mx,my,52)) return [mx,my];
  const base=Math.atan2(my,mx), side=e.ai.s||1;
  for(const off of [.55*side,-.55*side,1.05*side,-1.05*side,1.55*side,-1.55*side,2.1*side,-2.1*side]){
    const a=base+off, tx=Math.cos(a), ty=Math.sin(a);
    if(!wallAhead(e,tx,ty,52)) return [tx,ty];
  }
  return [-mx/l,-my/l];
}
function ai(e,dt){
  const holdTarget=holderOf(e); // 有人正在守圈:優先去阻止
  const eligible=e.bounty>=SETTLE_BOUNTY&&!(e.tauntT>0);
  const t=chooseTarget(e), td=t?Math.hypot(t.x-e.x,t.y-e.y):1e9;
  const bx=nearestBox(e), bd=bx?Math.hypot(bx.x-e.x,bx.y-e.y):1e9;
  let tg=t, d=td, isBox=false;
  if(!eligible&&!holdTarget&&bx&&(!t||(bd<td*.6&&td>e.d.rg*.8))&&!(e.tauntT>0)){ tg=bx; d=bd; isBox=true; }
  const a=tg?Math.atan2(tg.y-e.y,tg.x-e.x):0;
  e.ai.t-=dt; if(e.ai.t<=0){ e.ai.s=Math.random()<.5?1:-1; e.ai.t=1+Math.random()*1.5; }
  let cn=null, cd=340;
  for(const c of G.coins){ if(G.final&&Math.hypot(c.x-CENTER.x,c.y-CENTER.y)>zoneRadius()-30) continue; const k=Math.hypot(c.x-e.x,c.y-e.y); if(k<cd){cd=k;cn=c;} }
  let mx=0,my=0;
  const dcC=Math.hypot(CENTER.x-e.x,CENTER.y-e.y), zr=zoneRadius();
  if(G.final&&dcC>Math.max(55,zr-70)){ mx=CENTER.x-e.x; my=CENTER.y-e.y; } // 決戰圈:先進圈,不站在圈外等死
  else if(eligible){
    // 賞金達 $800:前往中央結算中圈並守住,不追出圈外
    const dc=Math.hypot(CENTER.x-e.x,CENTER.y-e.y);
    if(dc>55){ mx=CENTER.x-e.x; my=CENTER.y-e.y; }
    else { const aa=Math.atan2(e.y-CENTER.y,e.x-CENTER.x)+Math.PI/2*e.ai.s; mx=Math.cos(aa)*.55+(CENTER.x-e.x)/160; my=Math.sin(aa)*.55+(CENTER.y-e.y)/160; }
  }
  else if(holdTarget){ mx=holdTarget.x-e.x; my=holdTarget.y-e.y; if(td<e.d.rg*.55){ mx*=.25; my*=.25; } }
  else if(cn&&td>e.d.rg*.7&&!(e.tauntT>0)){ mx=cn.x-e.x; my=cn.y-e.y; }
  else if(tg){
    const want=e.d.s1t==='taunt'||e.d.s1t==='slam'||e.d.s1t==='clawdash'?e.d.rg*.75:e.d.rg*.72;
    if(d>want){ mx=Math.cos(a); my=Math.sin(a); }
    else if(d<e.d.rg*.32&&!isBox&&e.d.rg>300){ mx=-Math.cos(a); my=-Math.sin(a); }
    if(!isBox){ mx+=-Math.sin(a)*e.ai.s*.6; my+=Math.cos(a)*e.ai.s*.6; }
  } else { mx=CENTER.x-e.x; my=CENTER.y-e.y; }
  if(G.final&&dcC<=zr&&(mx||my)){ // 已在圈內:移動方向不把自己帶出圈(追圈外目標改往中央/切線)
    const l=Math.hypot(mx,my)||1, nx=e.x+mx/l*70, ny=e.y+my/l*70;
    if(Math.hypot(nx-CENTER.x,ny-CENTER.y)>zr-25){ mx=CENTER.x-e.x; my=CENTER.y-e.y; if(Math.hypot(mx,my)<40){ const aa=Math.atan2(e.y-CENTER.y,e.x-CENTER.x)+Math.PI/2*e.ai.s; mx=Math.cos(aa); my=Math.sin(aa); } }
  }
  [mx,my]=steerAroundWalls(e,mx,my);
  if(G.final&&dcC>zr){ mx=CENTER.x-e.x; my=CENTER.y-e.y; } // 繞牆也不能把圈外 AI 帶離中央方向
  if(eligible&&Math.hypot(CENTER.x-e.x,CENTER.y-e.y)<=CENTER_R-25){ // 已在圈內:別被繞牆邏輯帶出圈
    const nx=e.x+mx*40, ny=e.y+my*40;
    if(Math.hypot(nx-CENTER.x,ny-CENTER.y)>CENTER_R-18){ mx=CENTER.x-e.x; my=CENTER.y-e.y; }
  }
  if(e.esc&&e.esc.t>0&&!eligible){ e.esc.t-=dt; mx=e.esc.x; my=e.esc.y; }
  const px=e.x, py=e.y; move(e,mx,my,dt);
  if(mx||my){
    e.stk=Math.hypot(e.x-px,e.y-py)<e.spd*dt*.3?(e.stk||0)+dt:0;
    if(e.stk>.22){
      const l=Math.hypot(mx,my)||1, sg=Math.random()<.5?1:-1;
      e.esc={x:-my/l*sg+(Math.random()-.5)*.6,y:mx/l*sg+(Math.random()-.5)*.6,t:.75}; e.stk=0;
    }
  }
  // 施放技能一(守圈中也照常還擊,但不離開中圈)
  if(tg&&e.scd<=0&&!e.hammerOut){
    const inRange=isBox?d<e.d.rg*.95:(e.d.s1t==='taunt'?d<e.d.rg*.92:e.d.s1t==='slam'?d<e.d.rg*.95:d<e.d.rg*.95);
    if(inRange) skill1(e,a+(isBox?0:(Math.random()-.5)*.2));
  }
  // 技能二與大招
  const rocketFury=e.d.s2t==='rocket'&&e.rocketFury>0;
  if(e.s2cd<=0&&tg&&(rocketFury?d<560:!isBox&&d<e.d.rg*1.05)){ // 火箭狂暴:AI 每 0.5 秒連放
    const selfCast=['barrier','guard','charge','rewind','vibranium'].includes(e.d.s2t);
    if(!selfCast||e.hp<e.max*.65||d<e.d.rg*.6||eligible) skill2(e,a+(Math.random()-.5)*.15);
  }
  if(e.chg>=1&&tg&&!isBox&&(e.d.su==='snap'||e.d.su==='heal'||e.d.su==='shield'||d<e.d.rg*.95)) superAtk(e,a);
}
function respawn(e){ // 90 秒前才可復活:賞金清 0(玩家保險保留一部分),守圈進度清 0
  if(e.eliminated||G.final) return;
  const sp=SPAWN[e.idx]; // 回到自己的固定重生點
  const pre=e.deathPre!==null?e.deathPre:e.bounty;
  e.bounty=e.retainBounty||0; e.hold=0; e.inCenter=false; e.announced800=e.bounty>=SETTLE_BOUNTY;
  if(e.isP&&upLv('recover')&&e.deathLost>0) G.recover+=Math.round(e.deathLost*upLv('recover')*.1); // 死亡回本:以失去的賞金計算
  e.deathPre=null; e.deathLost=0;
  e.x=sp[0]; e.y=sp[1]; e.hp=e.max; e.dead=false; e.spawnShield=2; e.burnT=0; e.burnBy=null; e.tauntT=0; e.tauntBy=null; e.webRoot=0; e.webSlow=0; e.buf.slow=0; e.scd=e.d.s1t==='hammer'?e.scd:0; e.hammerOut=false; e.rocketFury=0; e.s2cd=Math.min(e.s2cd,2);
  G.fx.push({x:e.x,y:e.y-34,t:'復活!',c:'#7fd8ff',l:1});
  if(e.isP) say(e.bounty>0?'在固定重生點復活!保險保留賞金 $'+e.bounty+'(原 $'+pre+'),其餘清零':'在固定重生點復活!賞金已清 0,重新討債');
  computeWanted(true); // 清零後通緝重新判定
}
function update(dt){
  if(G.over) return;
  G.t-=dt; if(G.msg>0&&(G.msg-=dt)<=0) $('#msg').textContent='';
  const P=G.P;
  if(!G.final&&G.t<=FINAL_AT) startFinal(); // 滿 90 秒無人完成結算(結算成功比賽早已結束)
  if(G.over) return;
  if(!G.doubleWarned&&G.t<=DOUBLE_AT){ G.doubleWarned=true; say('⏰ 最後 30 秒:雙倍賞金!'); }
  for(const e of G.ents){
    if(G.over) return;
    if(e.dead){ if(!e.eliminated){ e.rt-=dt; e.scd=Math.max(0,e.scd-dt); e.s2cd=Math.max(0,e.s2cd-dt); if(e.rt<=0&&G.t>0&&!G.final) respawn(e); } continue; }
    e.scd=Math.max(0,e.scd-dt); e.s2cd=Math.max(0,e.s2cd-dt); e.rocketFury=Math.max(0,(e.rocketFury||0)-dt);
    e.ld+=dt; e.rev=Math.max(0,e.rev-dt);
    e.spawnShield=Math.max(0,(e.spawnShield||0)-dt);
    if(e.tauntT>0){ e.tauntT-=dt; if(e.tauntT<=0) e.tauntBy=null; }
    if(e.burnT>0){ e.burnT-=dt; e.burnTick-=dt; // 仇恨灼燒逐跳扣血(每 0.5 秒 30 點)
      while(e.burnTick<=0&&!e.dead){ e.burnTick+=BURN_TICK; burnDamage(e.burnBy,e); }
      if(e.burnT<=0){ e.burnT=0; e.burnBy=null; }
      if(e.dead) continue; }
    e.vol=e.vol.filter(v=>{ v.t-=dt; if(v.t<=0){ volley(e,v.a); return false; } return true; });
    for(const k in e.buf) e.buf[k]=Math.max(0,e.buf[k]-dt);
    if(e.webRoot>0) e.webRoot=Math.max(0,e.webRoot-dt); // 蛛網定住倒數;期間 webSlow 不扣
    else if(e.webSlow>0) e.webSlow=Math.max(0,e.webSlow-dt); // 定住結束後才開始緩速 45% 倒數
    if(e.isP) move(e,(keys.d||keys.arrowright?1:0)-(keys.a||keys.arrowleft?1:0)+joy.x,(keys.s||keys.arrowdown?1:0)-(keys.w||keys.arrowup?1:0)+joy.y,dt);
    else ai(e,dt);
    if(e.ld>3) heal(e,e.max*.08*dt); // 脫戰 3 秒後緩慢回血,人人相同
    if(e.buf.dash>0&&e.dashDmg>0) for(const o of G.ents)
      if(o!==e&&!o.dead&&!e.dh.has(o)&&Math.hypot(o.x-e.x,o.y-e.y)<e.r+o.r+8){ e.dh.add(o); dealDamage(e,o,e.dashDmg); }
    // 撿賞金幣:+賞金並小回血
    G.coins=G.coins.filter(c=>{
      if(Math.hypot(c.x-e.x,c.y-e.y)>e.r+12) return true;
      const gain=30*dbl(); e.bounty+=gain; heal(e,e.max*.04);
      if(e.isP){ G.coinsPicked++; G.bountyEarned+=gain; G.fx.push({x:e.x,y:e.y-30,t:'💰賞金幣 +'+gain,c:'#ffc83a',l:.9}); }
      computeWanted(true);
      return false;
    });
    // 結算中圈:賞金達 $800 且活著站在圈內才累積;離開暫停,死亡在 eliminate 歸零
    e.inCenter=Math.hypot(e.x-CENTER.x,e.y-CENTER.y)<=CENTER_R;
    if(e.bounty>=SETTLE_BOUNTY){
      if(!e.announced800){ e.announced800=true; if(e.isP){ G.reached800=true; say('✅ 賞金達 $800!到中央結算中圈守住 10 秒完成結算'); } else say('⚠️ '+e.name+' 賞金達 $800,正前往中央結算中圈!'); }
      if(e.inCenter){ e.hold+=dt; if(e.isP){ G.holdTime+=dt; G.holdBest=Math.max(G.holdBest,e.hold); } if(e.hold>=SETTLE_HOLD){ finish('settle',e); return; } }
    } else e.announced800=false;
  }
  if(G.final&&!G.over){ // 決戰圈外環境傷害:每秒 300,不給擊殺者賞金,死亡照淘汰處理
    const zr=zoneRadius();
    for(const e of G.ents){
      if(e.dead) continue;
      if(Math.hypot(e.x-CENTER.x,e.y-CENTER.y)<=zr) continue;
      e.hp-=ZONE_DPS*dt; e.ld=0; e.rev=1; e.zoneFx-=dt;
      if(e.zoneFx<=0){ e.zoneFx=1; G.fx.push({x:e.x,y:e.y-34,t:'⭕圈外 -'+ZONE_DPS,c:'#ff8fa0',l:.9}); }
      if(e.hp<=0&&!e.dead){ eliminate(e,null,{zone:true}); if(G.over) return; }
    }
  }
  for(const bx of G.boxes) if(bx.big&&bx.dead){ bx.respawnT-=dt; if(bx.respawnT<=0){ bx.dead=false; bx.hp=bx.max; say('💰 中央金幣箱已重生!'); } }
  for(const b of G.bul){
    if(G.over) return;
    if(b.life<=0) continue;
    b.age+=dt;
    if(b.ret&&!b.returned&&b.age>=b.maxLife){ b.returned=true; b.hit.clear(); } // 去程走滿射程才回頭,回程可再穿透命中一次
    if(b.ret&&b.returned){ // 鐵鎚飛回主人手中
      const dd=Math.hypot(b.o.x-b.x,b.o.y-b.y)||1;
      b.vx=(b.o.x-b.x)/dd*b.bs; b.vy=(b.o.y-b.y)/dd*b.bs;
      if(dd<26){ b.life=-1; finishHammer(b.o); continue; } // 回手那一刻開始 1.6 秒冷卻
    }
    if(b.ret&&b.age>5){ b.life=-1; finishHammer(b.o); continue; } // 異常逾時:解除飛行狀態+1.6 秒冷卻,不永久卡住
    b.x+=b.vx*dt; b.y+=b.vy*dt; b.life-=dt;
    if(b.ret){ if(b.o.dead){ b.life=-1; finishHammer(b.o); continue; } } // 主人死亡等異常消失
    else if(b.life<=0||b.x<0||b.y<0||b.x>W||b.y>H||(!b.gh&&hitWall(b.x,b.y,2))){ b.life=-1; continue; }
    for(const bx of G.boxes) if(!bx.dead&&!b.hit.has(bx)&&Math.abs(b.x-bx.x)<bx.s+b.r&&Math.abs(b.y-bx.y)<bx.s+b.r){
      b.hit.add(bx); damageBox(bx,b.dmg,b.o); if(!b.pi) b.life=-1;
      if(b.life<=0) break;
    }
    if(b.life<=0) continue;
    for(const e of G.ents) if(e!==b.o&&!e.dead&&!b.hit.has(e)&&Math.hypot(e.x-b.x,e.y-b.y)<e.r+b.r){
      b.hit.add(e);
      if(b.ultWeb) applyWebUlt(b.o,e); else if(b.kind==='web') e.buf.slow=Math.max(e.buf.slow,2);
      dealDamage(b.o,e,b.dmg);
      if(b.kind==='lightning'){ // 連鎖電擊
        let best=null,bd=190;
        for(const o of G.ents) if(o!==b.o&&o!==e&&!o.dead){ const dd=Math.hypot(o.x-e.x,o.y-e.y); if(dd<bd){bd=dd;best=o;} }
        if(best){ G.fx.push({x:best.x,y:best.y-26,t:'⚡連鎖',c:'#ffe46b',l:.6}); dealDamage(b.o,best,b.dmg*.5); }
      }
      if(b.kind==='shield'&&b.bounces>0){ // 盾牌彈跳
        let best=null,bd=310;
        for(const o of G.ents) if(o!==b.o&&!o.dead&&!b.hit.has(o)){ const dd=Math.hypot(o.x-b.x,o.y-b.y); if(dd<bd){bd=dd;best=o;} }
        if(best){ const dd=Math.hypot(best.x-b.x,best.y-b.y)||1; b.vx=(best.x-b.x)/dd*b.bs; b.vy=(best.y-b.y)/dd*b.bs; b.life=Math.max(b.life,.7); b.bounces--; break; }
      }
      if(!b.pi){ b.life=-1; break; }
    }
  }
  G.bul=G.bul.filter(b=>b.life>0); G.boxes=G.boxes.filter(b=>b.big||!b.dead); // 中央金幣箱保留等重生
  for(const f of G.fx){ f.l-=dt; f.y-=30*dt; } G.fx=G.fx.filter(f=>f.l>0);
  if(G.lockFx&&(G.lockFx.t-=dt)<=0) G.lockFx=null;
  computeWanted(false);
  checkLeader800(); // 擊倒/撿幣/死亡掉賞金/被超越都在這裡統一判定第一名 $800 漸現
  // HUD:目標 / 賞金排行榜(固定顯示全部 6 人)
  const order=rankOrder(); // 與死亡畫面名次/結算名次同一套排序
  const tt=Math.max(0,Math.ceil(G.t));
  $('#timer').textContent=Math.floor(tt/60)+':'+String(tt%60).padStart(2,'0')+(G.final?' ⭕決戰':'')+(G.t<=DOUBLE_AT?' 💰×2':'');
  const holder=holderOf(null);
  let obj, ofrac;
  if(P.bounty<SETTLE_BOUNTY){ obj='🎯 賞金 <b>$'+P.bounty+' / $'+SETTLE_BOUNTY+'</b>,達標後到中央結算中圈守住 '+SETTLE_HOLD+' 秒'; ofrac=P.bounty/SETTLE_BOUNTY; }
  else if(P.inCenter&&!P.dead){ obj='🟡 <b>守圈中 '+P.hold.toFixed(1)+' / '+SETTLE_HOLD+' 秒</b>,別離開中圈、別死亡!'; ofrac=P.hold/SETTLE_HOLD; }
  else { obj='✅ 已達 $'+SETTLE_BOUNTY+'!前往<b>中央結算中圈</b>守住 '+SETTLE_HOLD+' 秒(進度 '+P.hold.toFixed(1)+' 秒)'; ofrac=P.hold/SETTLE_HOLD; }
  if(holder&&!holder.isP) obj+='<br><span class="warn">⚠️ '+esc(holder.name)+' 正在守圈 '+holder.hold.toFixed(1)+' / '+SETTLE_HOLD+' 秒,快去阻止!</span>';
  if(G.final){
    const zr=Math.round(zoneRadius()), aliveN=G.ents.filter(e=>!e.dead).length;
    if(P.eliminated) obj+='<br><span class="warn">☠️ 你已淘汰,不能復活 · 目前第 '+(order.indexOf(P)+1)+' 名 / '+G.ents.length+' 人 · 觀戰中(鏡頭跟隨賞金第一名),或按「立即結算賞金」以此名次離場</span>';
    else if(!P.dead&&Math.hypot(P.x-CENTER.x,P.y-CENTER.y)>zoneRadius()) obj+='<br><span class="warn">⭕ 你在決戰圈外!每秒 -'+ZONE_DPS+' 血,快往中央跑!</span>';
    else obj+='<br>⭕ <b>決戰圈</b>半徑 '+zr+' · 取消重生,死亡淘汰 · 存活 '+aliveN+' 人,最後 1 人奪冠';
  } else if(G.t<=FINAL_AT+15&&G.t>FINAL_AT) obj+='<br><span class="warn">⏳ '+Math.ceil(G.t-FINAL_AT)+' 秒後若無人結算,進入決戰圈(取消重生、開始刷圈)</span>';
  if(P.rocketFury>0) obj+='<br>🚀 <b>火箭狂暴 '+P.rocketFury.toFixed(1)+' 秒</b>:廢鐵火箭炮冷卻 0.5 秒,連續放!';
  if(P.webRoot>0&&!P.dead) obj+='<br><span class="warn">🕸️ 被蛛網定住 '+P.webRoot.toFixed(1)+' 秒:不能移動/位移,技能仍可施放;之後緩速 45% '+WEB_SLOW_DUR.toFixed(1)+' 秒</span>';
  else if(P.webSlow>0&&!P.dead) obj+='<br><span class="warn">🕸️ 蛛網緩速 45% · 剩 '+P.webSlow.toFixed(1)+' 秒</span>';
  $('#objective').innerHTML=obj+'<div class="obar"><i style="width:'+clamp(ofrac,0,1)*100+'%"></i></div>';
  $('#board').innerHTML='<div class="bhead">'+(G.final?'💰 賞金榜(⭕決戰圈 · 死亡淘汰 · 最後存活奪冠)':'💰 賞金榜(達 $'+SETTLE_BOUNTY+' 守中圈 '+SETTLE_HOLD+' 秒結算)')+'</div>'+order.map((e,i)=>{
    const st=e.eliminated?'☠️ 已淘汰(不能復活)':e.dead?'💀 復活倒數 '+Math.ceil(e.rt)+' 秒 · 復活賞金清 0'+(e.retainBounty?' (保險保留 $'+e.retainBounty+')':''):(G.final&&Math.hypot(e.x-CENTER.x,e.y-CENTER.y)>zoneRadius()?'⭕ 圈外扣血中':e.inCenter&&e.bounty>=SETTLE_BOUNTY?'🟡 守圈中 '+e.hold.toFixed(1)+'/'+SETTLE_HOLD+' 秒':e.bounty>=SETTLE_BOUNTY?'✅ 已達門檻,前往中圈':e.wanted?'👑 通緝目標(受傷 +5%)':'距離門檻 $'+(SETTLE_BOUNTY-e.bounty));
    return '<div class="brow '+(e.isP?'me':'')+' '+(e.wanted?'wanted':'')+' '+(e.inCenter&&e.bounty>=SETTLE_BOUNTY&&!e.dead?'holding':'')+'"><span>'+(i+1)+'.</span><span class="nm">'+e.d.i+' '+esc(e.name)+'</span><span>💰$'+e.bounty+'</span><span class="st">擊倒 '+e.kills+' / 死亡 '+e.deaths+' · '+st+'</span><span class="pbar"><i style="width:'+clamp(e.bounty/SETTLE_BOUNTY,0,1)*100+'%"></i></span></div>';
  }).join('');
  const es=$('#earlySettle');
  es.hidden=!P.dead||G.over;
  const canSettle=P.bounty>=EARLY_SETTLE_MIN;
  es.disabled=!canSettle;
  const myRank=order.indexOf(P)+1, rankTxt='目前第 '+myRank+' 名 / '+G.ents.length+' 人'; // 死亡畫面先講名次,按下結算即以此名次離場(與排行榜同一套排序)
  if(P.dead&&!canSettle) es.innerHTML='💰 賞金需達 $'+EARLY_SETTLE_MIN+' 才能結算(目前 $'+P.bounty+' · '+rankTxt+')<small>'+(P.eliminated?'☠️ 已淘汰不能復活 · 只能觀戰到比賽結束':'或等 '+Math.ceil(P.rt)+' 秒復活:賞金清 0'+(P.retainBounty?' (保險保留 $'+P.retainBounty+')':''))+'</small>';
  else if(P.dead&&P.eliminated) es.innerHTML='💰 立即結算賞金 $'+P.bounty+' · 以第 '+myRank+' 名 / '+G.ents.length+' 人結算<small>☠️ 已淘汰不能復活 · 或不按此鈕,觀戰到比賽結束看結果</small>';
  else if(P.dead) es.innerHTML='💰 立即結算賞金 $'+P.bounty+' · 以第 '+myRank+' 名 / '+G.ents.length+' 人結算<small>保留賞金離場 · 已達 $'+EARLY_SETTLE_MIN+' 門檻 · 或等 '+Math.ceil(P.rt)+' 秒復活:賞金清 0'+(P.retainBounty?' (保險保留 $'+P.retainBounty+')':'')+'</small>';
  $('#hpbar').style.width=Math.max(0,P.hp)/P.max*100+'%';
  $('#hptxt').textContent=P.eliminated?'☠️ 已淘汰 · 觀戰中':P.dead?('復活倒數 '+Math.ceil(P.rt)):Math.round(Math.max(0,P.hp))+' / '+Math.round(P.max);
  const atkEl=$('#atk'); atkEl.classList.toggle('cooling',P.dead||P.hammerOut||P.scd>0);
  const asm=atkEl.querySelector('small'); if(asm) asm.textContent=P.hammerOut?'鐵鎚飛行中':P.scd>0?P.scd.toFixed(1)+'s':'就緒';
  const sk2El=$('#sk2'); sk2El.classList.toggle('cooling',P.dead||P.s2cd>0);
  const s2sm=sk2El.querySelector('small');
  if(s2sm) s2sm.textContent=P.rocketFury>0?(P.s2cd>0?P.s2cd.toFixed(1)+'s · 🚀'+P.rocketFury.toFixed(1):'就緒 · 🚀'+P.rocketFury.toFixed(1)):(P.s2cd>0?P.s2cd.toFixed(1)+'s':'就緒');
  const sf=$('#supfill'); if(sf) sf.style.height=P.chg*100+'%';
  $('#sup').classList.toggle('ready',P.chg>=1&&!P.dead); $('#sup').classList.toggle('cooling',P.dead);
  const ssm=$('#sup small'); if(ssm) ssm.textContent=P.chg>=1?'就緒!':Math.floor(P.chg*100)+'%';
  if(G.t<=0) finish('time');
}
function camTarget(){ // 玩家決戰淘汰後觀戰:鏡頭跟隨存活賞金第一名(無存活者看中央)
  const P=G.P;
  if(P.dead&&P.eliminated){ let lead=null; for(const e of G.ents) if(!e.dead&&(!lead||e.bounty>lead.bounty)) lead=e; return lead||CENTER; }
  return P;
}
const mm=$('#minimap'), mmx=mm.getContext('2d');
function drawMinimap(){ // 左上微型地圖:邊界/建築/結算圈/金幣箱/重生點/鏡頭範圍,只標自己與賞金第一名
  const mw=mm.width, mh=mm.height, sx=mw/W, sy=mh/H, P=G.P;
  mmx.fillStyle='#182242'; mmx.fillRect(0,0,mw,mh);
  mmx.fillStyle='#46557e';
  for(const w of WALLS) mmx.fillRect(w[0]*sx,w[1]*sy,Math.max(2,w[2]*sx),Math.max(2,w[3]*sy));
  // 中央結算中圈
  mmx.fillStyle='#ffc83a33'; mmx.beginPath(); mmx.arc(CENTER.x*sx,CENTER.y*sy,CENTER_R*sx,0,7); mmx.fill();
  mmx.strokeStyle='#ffc83a'; mmx.lineWidth=2.5; mmx.setLineDash([6,4]); mmx.beginPath(); mmx.arc(CENTER.x*sx,CENTER.y*sy,CENTER_R*sx,0,7); mmx.stroke(); mmx.setLineDash([]);
  // 金庫與中央金幣箱
  for(const b of G.boxes){
    if(b.big){ mmx.fillStyle=b.dead?'#6a6a6a':'#ffc83a'; mmx.strokeStyle='#000'; mmx.lineWidth=1.5;
      mmx.fillRect(b.x*sx-6,b.y*sy-6,12,12); mmx.strokeRect(b.x*sx-6,b.y*sy-6,12,12);
      mmx.fillStyle='#2a1c00'; mmx.font='900 10px sans-serif'; mmx.textAlign='center'; mmx.textBaseline='middle'; mmx.fillText('$',b.x*sx,b.y*sy+1); }
    else if(!b.dead){ mmx.fillStyle='#ffb020'; mmx.fillRect(b.x*sx-2.5,b.y*sy-2.5,5,5); }
  }
  // 固定重生點
  G.ents.forEach((e,i)=>{ const sp=SPAWN[i];
    mmx.strokeStyle=e.d.c; mmx.lineWidth=2; mmx.strokeRect(sp[0]*sx-5,sp[1]*sy-5,10,10);
  });
  if(G.final){ // 決戰安全圈(圈外紅色遮罩)
    const zr=zoneRadius();
    mmx.fillStyle='#e02b3c55'; mmx.beginPath(); mmx.rect(0,0,mw,mh); mmx.arc(CENTER.x*sx,CENTER.y*sy,zr*sx,0,7,true); mmx.fill('evenodd');
    mmx.strokeStyle='#ff5d5d'; mmx.lineWidth=2.5; mmx.beginPath(); mmx.arc(CENTER.x*sx,CENTER.y*sy,zr*sx,0,7); mmx.stroke();
  }
  // 目前鏡頭範圍(觀戰時跟隨第一名)
  const CAM=camTarget(), vw2=VW/ZOOM, vh2=VH/ZOOM;
  mmx.strokeStyle='#ffffffaa'; mmx.lineWidth=1.5;
  mmx.strokeRect((CAM.x-vw2/2)*sx,(CAM.y-VH*CAM_Y/ZOOM)*sy,vw2*sx,vh2*sy);
  // 微型地圖只顯示:玩家自己 + 目前賞金第一名(金色皇冠);其他參賽者一律不顯示,守圈者也不例外
  let leader=P;
  for(const e of G.ents) if(!e.dead&&e.bounty>(leader.dead?-1:leader.bounty)) leader=e; // 第一名只看存活者
  const mark=(e,isLeader)=>{
    const pos=e.dead?SPAWN[e.idx]:[e.x,e.y], x=pos[0]*sx, y=pos[1]*sy;
    if(isLeader){ mmx.strokeStyle='#ffc83a'; mmx.lineWidth=3; mmx.beginPath(); mmx.arc(x,y,9,0,7); mmx.stroke();
      mmx.font='15px serif'; mmx.textAlign='center'; mmx.textBaseline='middle'; mmx.fillText('👑',x,y-15); }
    mmx.globalAlpha=e.dead?.55:1;
    mmx.fillStyle=e.d.c; mmx.strokeStyle=e.isP?'#fff':'#ffc83a'; mmx.lineWidth=e.isP?3:2;
    mmx.beginPath(); mmx.arc(x,y,e.isP?6:5.5,0,7); mmx.fill(); mmx.stroke();
    if(e.isP){ mmx.fillStyle='#fff'; mmx.beginPath(); mmx.arc(x,y,2,0,7); mmx.fill(); }
    if(e.dead){ mmx.strokeStyle='#fff'; mmx.lineWidth=2; mmx.beginPath();
      mmx.moveTo(x-4,y-4); mmx.lineTo(x+4,y+4); mmx.moveTo(x+4,y-4); mmx.lineTo(x-4,y+4); mmx.stroke(); }
    mmx.globalAlpha=1;
  };
  if(leader!==P) mark(leader,true); // 玩家自己是第一名時合併成一個標記
  mark(P,leader===P);
  mmx.strokeStyle='#ffc83a88'; mmx.lineWidth=2; mmx.strokeRect(1,1,mw-2,mh-2);
}
function draw(){
  const P=G.P, CAM=camTarget();
  cx.fillStyle='#070a1c'; cx.fillRect(0,0,VW,VH);
  cx.save(); cx.translate(VW/2-CAM.x*ZOOM,VH*CAM_Y-CAM.y*ZOOM); cx.scale(ZOOM,ZOOM);
  // 城市地面:柏油街道 + 路口標線
  cx.fillStyle='#232a42'; cx.fillRect(0,0,W,H);
  cx.fillStyle='#1e2438'; for(let x=0;x<W;x+=80) for(let y=(x/80%2)*80;y<H;y+=160) cx.fillRect(x,y,80,80);
  cx.strokeStyle='#ffc83a66'; cx.lineWidth=3; cx.setLineDash([26,20]);
  cx.beginPath(); cx.moveTo(0,H/2); cx.lineTo(W,H/2); cx.moveTo(W/2,0); cx.lineTo(W/2,H); cx.stroke(); cx.setLineDash([]);
  // 中央結算中圈:半徑 150,賞金達 $800 者在圈內守住 10 秒完成結算
  cx.fillStyle='#ffc83a22'; cx.beginPath(); cx.arc(CENTER.x,CENTER.y,CENTER_R,0,7); cx.fill();
  cx.strokeStyle='#ffc83a'; cx.lineWidth=5; cx.setLineDash([16,10]); cx.beginPath(); cx.arc(CENTER.x,CENTER.y,CENTER_R,0,7); cx.stroke(); cx.setLineDash([]);
  cx.strokeStyle='#e02b3c'; cx.lineWidth=3; cx.beginPath(); cx.arc(CENTER.x,CENTER.y,CENTER_R-14,0,7); cx.stroke();
  const holder=holderOf(null);
  if(holder){ cx.strokeStyle=holder.isP?'#5cff6e':'#ff5d5d'; cx.lineWidth=11; cx.lineCap='round';
    cx.beginPath(); cx.arc(CENTER.x,CENTER.y,CENTER_R+9,-Math.PI/2,-Math.PI/2+Math.PI*2*clamp(holder.hold/SETTLE_HOLD,0,1)); cx.stroke(); }
  cx.fillStyle='#ffe9a3'; cx.font='900 25px sans-serif'; cx.textAlign='center'; cx.textBaseline='middle';
  cx.strokeStyle='#000'; cx.lineWidth=5; cx.strokeText('🏦 結算中圈',CENTER.x,CENTER.y-CENTER_R+30); cx.fillText('🏦 結算中圈',CENTER.x,CENTER.y-CENTER_R+30);
  cx.font='800 17px sans-serif'; cx.strokeText('賞金 $'+SETTLE_BOUNTY+' · 守住 '+SETTLE_HOLD+' 秒',CENTER.x,CENTER.y-CENTER_R+56); cx.fillText('賞金 $'+SETTLE_BOUNTY+' · 守住 '+SETTLE_HOLD+' 秒',CENTER.x,CENTER.y-CENTER_R+56);
  if(G.final){ // 決戰安全圈:圈外紅色毒圈,邊界亮紅
    const zr=zoneRadius();
    cx.fillStyle='#e02b3c38'; cx.beginPath(); cx.rect(-400,-400,W+800,H+800); cx.arc(CENTER.x,CENTER.y,zr,0,7,true); cx.fill('evenodd');
    cx.strokeStyle='#ff5d5d'; cx.lineWidth=6; cx.beginPath(); cx.arc(CENTER.x,CENTER.y,zr,0,7); cx.stroke();
    cx.strokeStyle='#ffc83a'; cx.lineWidth=2; cx.setLineDash([14,10]); cx.beginPath(); cx.arc(CENTER.x,CENTER.y,Math.max(10,zr-10),0,7); cx.stroke(); cx.setLineDash([]);
    cx.fillStyle='#ffb3c0'; cx.font='900 20px sans-serif'; cx.strokeStyle='#000'; cx.lineWidth=5;
    const zy=Math.max(26,CENTER.y-zr+24);
    cx.strokeText('⭕ 決戰圈 · 圈外每秒 -'+ZONE_DPS,CENTER.x,zy); cx.fillText('⭕ 決戰圈 · 圈外每秒 -'+ZONE_DPS,CENTER.x,zy);
  }
  // 固定重生點標示(每人一個,顏色對應參賽者)
  G.ents.forEach((e,i)=>{ const sp=SPAWN[i];
    cx.strokeStyle=e.d.c; cx.lineWidth=3; cx.setLineDash([6,5]); cx.beginPath(); cx.arc(sp[0],sp[1],30,0,7); cx.stroke(); cx.setLineDash([]);
    cx.fillStyle=e.d.c+'44'; cx.beginPath(); cx.arc(sp[0],sp[1],30,0,7); cx.fill();
    cx.font='19px serif'; cx.textAlign='center'; cx.textBaseline='middle'; cx.fillText('🏠',sp[0],sp[1]-4);
    cx.fillStyle='#fff'; cx.font='700 11px sans-serif'; cx.strokeStyle='#000'; cx.lineWidth=3;
    cx.strokeText(e.name+' 重生點',sp[0],sp[1]+18); cx.fillText(e.name+' 重生點',sp[0],sp[1]+18);
  });
  // 大樓
  for(const w of WALLS){
    cx.fillStyle='#3d4a6e'; cx.fillRect(w[0],w[1],w[2],w[3]);
    cx.fillStyle='#2c3757'; cx.fillRect(w[0],w[1],w[2],10);
    cx.strokeStyle='#0a0f24'; cx.lineWidth=4; cx.strokeRect(w[0],w[1],w[2],w[3]);
    for(let x=w[0]+10;x<w[0]+w[2]-8;x+=18) for(let y=w[1]+16;y<w[1]+w[3]-8;y+=20){
      const lit=((x*7+y*13)%5)<2;
      cx.fillStyle=lit?'#ffe9a3':'#141b33'; cx.fillRect(x,y,9,11);
    }
  }
  // 賞金幣
  for(const c of G.coins){
    cx.save(); cx.translate(c.x,c.y); cx.shadowColor='#ffc83a'; cx.shadowBlur=12;
    cx.fillStyle='#ffc83a'; cx.beginPath(); cx.arc(0,0,10,0,7); cx.fill();
    cx.strokeStyle='#8a5f00'; cx.lineWidth=3; cx.stroke();
    cx.shadowBlur=0; cx.fillStyle='#8a5f00'; cx.font='900 13px sans-serif'; cx.textAlign='center'; cx.textBaseline='middle'; cx.fillText('$',0,1);
    cx.restore();
  }
  // 金庫與中央大型金幣箱
  for(const b of G.boxes){
    const s2=b.s;
    if(b.dead){ // 中央金幣箱重生倒數
      cx.globalAlpha=.45; cx.strokeStyle='#ffc83a'; cx.lineWidth=3; cx.setLineDash([7,6]); cx.strokeRect(b.x-s2,b.y-s2,s2*2,s2*2); cx.setLineDash([]); cx.globalAlpha=1;
      cx.fillStyle='#ffe9a3'; cx.font='900 17px sans-serif'; cx.textAlign='center'; cx.textBaseline='middle';
      cx.fillText('💰 '+Math.ceil(b.respawnT)+' 秒重生',b.x,b.y);
      continue;
    }
    cx.fillStyle=b.big?'#8a6a1f':'#5a6278'; cx.fillRect(b.x-s2,b.y-s2,s2*2,s2*2);
    cx.strokeStyle=b.big?'#ffc83a':'#141824'; cx.lineWidth=b.big?5:4; cx.strokeRect(b.x-s2,b.y-s2,s2*2,s2*2);
    cx.strokeStyle='#ffc83a'; cx.lineWidth=3; cx.beginPath(); cx.arc(b.x,b.y,b.big?18:10,0,7); cx.stroke();
    cx.fillStyle='#ffc83a'; cx.font='900 '+(b.big?24:12)+'px sans-serif'; cx.textAlign='center'; cx.textBaseline='middle'; cx.fillText('$',b.x,b.y+1);
    if(b.big){ cx.font='22px serif'; cx.fillText('👑',b.x,b.y-s2-24); }
    const bw=b.big?86:40;
    cx.fillStyle='#000'; cx.fillRect(b.x-bw/2,b.y-s2-14,bw,7); cx.fillStyle='#ffb020'; cx.fillRect(b.x-bw/2+1,b.y-s2-13,(bw-2)*Math.max(0,b.hp)/b.max,5);
  }
  // 點擊自動鎖定標記:短暫顯示鎖定的敵人/箱子與瞄準線
  if(G.lockFx&&!P.dead){
    const L=G.lockFx;
    cx.strokeStyle=L.kind==='enemy'?'#ff5d5d':'#ffb020'; cx.lineWidth=3; cx.setLineDash([6,5]);
    cx.beginPath(); cx.moveTo(P.x,P.y); cx.lineTo(L.x,L.y); cx.stroke(); cx.setLineDash([]);
    cx.lineWidth=4; cx.beginPath(); cx.arc(L.x,L.y,30,0,7); cx.stroke();
    cx.font='20px serif'; cx.textAlign='center'; cx.textBaseline='middle'; cx.fillText('🎯',L.x,L.y-42);
  }
  // 瞄準線
  for(const k of ['atk','sk2','sup']){
    const a=G.aim[k]; if(a&&!P.dead){
      const len=k==='atk'?P.d.rg:k==='sk2'?P.d.rg*.9:P.d.rg*1.15;
      cx.strokeStyle=k==='atk'?'#ff6b6b99':k==='sk2'?'#7fb2ff99':'#ffd94b99';
      cx.lineWidth=k==='sup'?14:8; cx.lineCap='round';
      cx.beginPath(); cx.moveTo(P.x,P.y); cx.lineTo(P.x+a.x*len,P.y+a.y*len); cx.stroke();
    }
  }
  // 英雄
  for(const e of G.ents){
    if(e.dead) continue; // 沒有隱身,所有敵人可見
    if(e.wanted){ cx.strokeStyle='#ffc83a'; cx.lineWidth=3; cx.setLineDash([6,5]); cx.beginPath(); cx.arc(e.x,e.y,e.r+12,0,7); cx.stroke(); cx.setLineDash([]); }
    cx.fillStyle='#0005'; cx.beginPath(); cx.ellipse(e.x,e.y+14,18,8,0,0,7); cx.fill();
    cx.fillStyle=e.d.c; cx.strokeStyle=e.isP?'#fff':e.wanted?'#ffc83a':'#000'; cx.lineWidth=4;
    cx.beginPath(); cx.arc(e.x,e.y,e.r,0,7); cx.fill(); cx.stroke();
    if(e.buf.shield>0||e.spawnShield>0){ cx.strokeStyle='#7fd8ff'; cx.lineWidth=3; cx.beginPath(); cx.arc(e.x,e.y,e.r+6,0,7); cx.stroke(); }
    if(e.buf.rage>0){ cx.strokeStyle='#ff6b2f'; cx.beginPath(); cx.arc(e.x,e.y,e.r+10,0,7); cx.stroke(); }
    cx.font='22px serif'; cx.textAlign='center'; cx.textBaseline='middle'; cx.fillText(e.d.i,e.x,e.y+1);
    cx.fillStyle='#000'; cx.fillRect(e.x-24,e.y-36,48,8);
    cx.fillStyle=e.isP?'#5cff6e':'#ff5d5d'; cx.fillRect(e.x-23,e.y-35,46*Math.max(0,e.hp)/e.max,6);
    cx.fillStyle=e.wanted?'#ffc83a':'#fff'; cx.font='700 11px sans-serif';
    cx.fillText((e.wanted?'👑通緝 ':'')+(e.webRoot>0?'🕸️定住 ':(e.webSlow>0?'🕸️緩速 ':''))+(e.burnT>0?'🔥':'')+(e.tauntT>0?'💢':'')+(e.bounty>=SETTLE_BOUNTY?'✅':'')+'💰'+e.bounty+' '+e.name,e.x,e.y-45);
    if(e.burnT>0){ cx.strokeStyle='#ff8a3c'; cx.lineWidth=3; cx.beginPath(); cx.arc(e.x,e.y,e.r+8,0,7); cx.stroke();
      cx.font='16px serif'; cx.fillText('🔥',e.x+e.r+4,e.y-e.r-2); } // 灼燒標記:橘圈+火焰,看得出在燒
    if(e.webRoot>0||e.webSlow>0){ // 蛛網標記:白色蛛網(放射線+雙圈)+狀態文字;定住粗亮、緩速細淡
      const rooted=e.webRoot>0;
      cx.strokeStyle=rooted?'#ffffff':'#ffffffaa'; cx.lineWidth=rooted?3:2;
      for(let i=0;i<8;i++){ const aa=i/8*Math.PI*2; cx.beginPath(); cx.moveTo(e.x+Math.cos(aa)*6,e.y+Math.sin(aa)*6); cx.lineTo(e.x+Math.cos(aa)*(e.r+11),e.y+Math.sin(aa)*(e.r+11)); cx.stroke(); }
      cx.beginPath(); cx.arc(e.x,e.y,e.r+5,0,7); cx.stroke();
      cx.beginPath(); cx.arc(e.x,e.y,e.r+11,0,7); cx.stroke();
      cx.font='16px serif'; cx.fillText('🕸️',e.x+e.r+6,e.y-e.r-4);
      cx.fillStyle='#fff'; cx.font='900 13px sans-serif'; cx.strokeStyle='#000'; cx.lineWidth=4;
      const wt=rooted?'🕸️ 定住 '+e.webRoot.toFixed(1)+' 秒':'🕸️ 緩速45% '+e.webSlow.toFixed(1)+' 秒';
      const wy=e.y+46+(e.rocketFury>0?18:0); cx.strokeText(wt,e.x,wy); cx.fillText(wt,e.x,wy);
    }
    if(e.inCenter&&e.bounty>=SETTLE_BOUNTY){ cx.fillStyle='#ffd94b'; cx.font='900 14px sans-serif'; cx.strokeStyle='#000'; cx.lineWidth=4;
      const ht='🟡 守圈 '+e.hold.toFixed(1)+'/'+SETTLE_HOLD+' 秒'; cx.strokeText(ht,e.x,e.y-62); cx.fillText(ht,e.x,e.y-62); }
    if(e.rocketFury>0){ cx.strokeStyle='#ffb020'; cx.lineWidth=3; cx.beginPath(); cx.arc(e.x,e.y,e.r+13,0,7); cx.stroke();
      cx.fillStyle='#ffb020'; cx.font='900 13px sans-serif'; cx.strokeStyle='#000'; cx.lineWidth=4;
      const rt2='🚀火箭狂暴 '+e.rocketFury.toFixed(1)+' 秒'; cx.strokeText(rt2,e.x,e.y+46); cx.fillText(rt2,e.x,e.y+46); }
  }
  // 投射物
  for(const b of G.bul){
    if(b.kind==='hammer'){ cx.font='22px serif'; cx.textAlign='center'; cx.textBaseline='middle'; cx.fillText('🔨',b.x,b.y); continue; }
    if(b.kind==='shield'){ cx.font='20px serif'; cx.textAlign='center'; cx.textBaseline='middle'; cx.fillText('🛡️',b.x,b.y); continue; }
    if(b.ultWeb){ cx.font='20px serif'; cx.textAlign='center'; cx.textBaseline='middle'; cx.fillText('🕸️',b.x,b.y); continue; } // 大招蛛網彈:命中定住+緩速
    cx.fillStyle=b.kind==='web'?'#f2f2f2':b.c; cx.strokeStyle='#000'; cx.lineWidth=2;
    cx.beginPath(); cx.arc(b.x,b.y,b.r,0,7); cx.fill(); cx.stroke();
    if(b.kind==='lightning'){ cx.strokeStyle='#ffe46b'; cx.lineWidth=2; cx.beginPath(); cx.moveTo(b.x-b.vx*.03,b.y-b.vy*.03); cx.lineTo(b.x,b.y); cx.stroke(); }
  }
  cx.font='900 17px sans-serif'; cx.textAlign='center';
  for(const f of G.fx){ cx.globalAlpha=Math.min(1,f.l*2); cx.strokeStyle='#000'; cx.lineWidth=4; cx.strokeText(f.t,f.x,f.y); cx.fillStyle=f.c; cx.fillText(f.t,f.x,f.y); }
  cx.globalAlpha=1;
  // 能量結界邊界
  cx.strokeStyle='#e02b3c'; cx.lineWidth=6; cx.strokeRect(0,0,W,H);
  cx.strokeStyle='#ffc83a'; cx.lineWidth=2; cx.strokeRect(7,7,W-14,H-14);
  cx.restore();
  // 方向箭頭:通緝目標 / 已達門檻時指向中央結算中圈(不在畫面內時)
  const arrow=(x,y,icon,color,off)=>{
    const sx=VW/2+(x-CAM.x)*ZOOM, sy=VH*CAM_Y+(y-CAM.y)*ZOOM;
    if(sx>=30&&sx<=VW-30&&sy>=30&&sy<=VH-30) return;
    const ax=clamp(sx,44+off,VW-44-off), ay=clamp(sy,70+off,VH-70-off), ang=Math.atan2(sy-ay,sx-ax);
    cx.save(); cx.translate(ax,ay); cx.rotate(ang);
    cx.fillStyle=color; cx.strokeStyle='#000'; cx.lineWidth=2;
    cx.beginPath(); cx.moveTo(20,0); cx.lineTo(-8,-11); cx.lineTo(-8,11); cx.closePath(); cx.fill(); cx.stroke();
    cx.restore();
    cx.font='18px serif'; cx.textAlign='center'; cx.fillText(icon,ax,ay-16);
  };
  const wanted=G.ents.find(e=>e.wanted&&!e.dead);
  if(wanted&&!wanted.isP) arrow(wanted.x,wanted.y,'👑','#ffc83a',0);
  if(P.bounty>=SETTLE_BOUNTY&&!P.inCenter&&!P.dead) arrow(CENTER.x,CENTER.y,'🏦','#5cff6e',46);
  drawMinimap();
  if(!P.dead&&(P.webRoot>0||P.webSlow>0)){ // 玩家被蛛網控制:畫面中央下方提示框(定住紅框、緩速白框),不擋技能鍵
    const rooted=P.webRoot>0;
    const txt=rooted?'🕸️ 被蛛網定住了! '+P.webRoot.toFixed(1)+' 秒不能移動(可放技能)':'🕸️ 蛛網緩速 45% · 剩 '+P.webSlow.toFixed(1)+' 秒';
    const fs=Math.min(26,Math.max(16,Math.floor(VW/24)));
    cx.font='900 '+fs+'px sans-serif'; cx.textAlign='center'; cx.textBaseline='middle';
    const tw=cx.measureText(txt).width+36, th=fs+24, tx=VW/2-tw/2, ty=VH*.64;
    cx.fillStyle=rooted?'#7a1020e6':'#141b3de6'; cx.fillRect(tx,ty,tw,th);
    cx.strokeStyle=rooted?'#ff5d5d':'#ffffff'; cx.lineWidth=3; cx.strokeRect(tx,ty,tw,th);
    cx.fillStyle='#fff'; cx.fillText(txt,VW/2,ty+th/2+1);
  }
  if(P.dead&&!P.eliminated){
    cx.fillStyle='#0008'; cx.fillRect(0,0,VW,VH);
    cx.fillStyle='#fff'; cx.font='900 38px sans-serif'; cx.textAlign='center';
    cx.fillText('你被擊倒了',VW/2,VH/2-24);
    cx.font='700 '+Math.min(20,Math.floor(VW/26))+'px sans-serif'; cx.fillStyle='#ffc83a'; // 窄螢幕縮字,名次那行不溢出
    cx.fillText(Math.ceil(P.rt)+' 秒後復活:賞金清 0'+(P.retainBounty?'(保險保留 $'+P.retainBounty+')':'')+' · $'+P.bounty+' · 第 '+playerRank()+' 名 / '+G.ents.length+' 人',VW/2,VH/2+18);
    cx.font='700 17px sans-serif'; cx.fillStyle='#fff';
    cx.fillText(P.bounty>=EARLY_SETTLE_MIN?'或按下方「立即結算賞金」保留賞金離場':'賞金未滿 $'+EARLY_SETTLE_MIN+' 不能結算,只能等復活',VW/2,VH/2+50);
  }
}
function loop(now){
  if(!G||G.over) return;
  try{ const dt=Math.min(.05,Math.max(0,(now-G.last)/1000)); G.last=now; update(dt); if(G&&!G.over) draw(); }
  catch(err){ console.error(err); $('#msg').textContent='錯誤:'+err.message; }
  if(G&&!G.over) raf=requestAnimationFrame(loop);
}
/* ---- 拖動技能鈕 ---- */
function bindDrag(el,key,fire){
  let st=null;
  el.onpointerdown=e=>{ el.setPointerCapture(e.pointerId); const r=el.getBoundingClientRect();
    st={cx:r.left+r.width/2,cy:r.top+r.height/2,sx:e.clientX,sy:e.clientY,max:0}; };
  el.onpointermove=e=>{
    if(!st||!G) return;
    st.max=Math.max(st.max,Math.hypot(e.clientX-st.sx,e.clientY-st.sy));
    const dx=e.clientX-st.cx, dy=e.clientY-st.cy, l=Math.hypot(dx,dy);
    G.aim[key]=st.max>=12&&l>14?{x:dx/l,y:dy/l}:null; // 拖動超過 12px 才進入手動瞄準
  };
  el.onpointercancel=()=>{ st=null; if(G) G.aim[key]=null; };
  el.onpointerup=e=>{
    if(!st||!G) return;
    st.max=Math.max(st.max,Math.hypot(e.clientX-st.sx,e.clientY-st.sy));
    const a=G.aim[key]; G.aim[key]=null; const clicked=st.max<12; st=null;
    const P=G.P; if(P.dead) return;
    if(clicked||!a){ autoFire(P,key); return; } // 點擊:自動鎖定附近敵人(優先)或箱子
    fire(P,Math.atan2(a.y,a.x)); // 拖動:手動瞄準方向施放,不被自動鎖定覆蓋
  };
}
{ const el=$('#joy'), knob=$('#joyKnob'); let pid=null;
  const setKnob=(dx,dy)=>{ knob.style.transform=`translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`; };
  const upd=e=>{ const r=el.getBoundingClientRect(), dx=e.clientX-(r.left+r.width/2), dy=e.clientY-(r.top+r.height/2), l=Math.hypot(dx,dy), m=Math.min(l,38), a=Math.atan2(dy,dx);
    joy.x=l>6?Math.cos(a)*m/38:0; joy.y=l>6?Math.sin(a)*m/38:0; setKnob(Math.cos(a)*m,Math.sin(a)*m); };
  const end=()=>{ pid=null; joy.x=joy.y=0; setKnob(0,0); };
  el.onpointerdown=e=>{ pid=e.pointerId; el.setPointerCapture(pid); upd(e); };
  el.onpointermove=e=>{ if(e.pointerId===pid) upd(e); };
  el.onpointerup=end; el.onpointercancel=end;
}
bindDrag($('#atk'),'atk',skill1);
bindDrag($('#sk2'),'sk2',skill2);
bindDrag($('#sup'),'sup',superAtk);
cv.addEventListener('pointerdown',e=>{
  if(!G||G.over||G.P.dead) return;
  skill1(G.P,Math.atan2(e.clientY-innerHeight*CAM_Y,e.clientX-innerWidth/2));
});
$('#quit').onclick=()=>{ if(G) G.over=true; cancelAnimationFrame(raf); joy.x=joy.y=0; for(const k in keys) keys[k]=0; $('#earlySettle').hidden=true; hideLeader800(); $('#battle').hidden=true; render(); };
$('#earlySettle').onclick=()=>{ if(G&&!G.over&&G.P.dead&&G.P.bounty>=EARLY_SETTLE_MIN) finish('early'); }; // 死亡時賞金達 $600 才能中途離場結算
$('#play').onclick=startBattle;

/* ---- 結算:settle=達 $800 守中圈 10 秒奪冠 / last=決戰最後存活者奪冠 / time=180 秒到以賞金排名 / early=死亡時立即結算離場 ---- */
function finish(mode,winner){
  if(!G||G.finished) return;
  G.finished=true; G.over=true; G.mode=mode||'time'; G.winner=winner||null;
  $('#earlySettle').hidden=true; hideLeader800(); joy.x=joy.y=0;
  const P=G.P;
  let order=rankOrder(); // 結算名次與戰鬥排行榜/死亡畫面同一套排序(含同分處理)
  if((G.mode==='settle'||G.mode==='last')&&winner) order=[winner,...order.filter(e=>e!==winner)]; // 守圈結算者/最後存活者名列第一
  const rank=order.indexOf(P)+1;
  const coins=Math.max(30,Math.round(P.bounty/8))+P.kills*10+G.recover;
  S.coins+=coins; S.chestN++; // 每場結算掉 1 個戰利品箱(死亡立即結算需賞金達 $600,已在按鈕端把關)
  const ms={ play:1,kill:P.kills,dmg:Math.round(G.dealt),heal:Math.round(G.healed),bounty:Math.round(G.bountyEarned),
    wanted:G.wantedKills,win:rank===1?1:0,cube:G.coinsPicked,hold:Math.floor(G.holdTime),holdBest:Math.floor(G.holdBest),
    box:G.boxBreaks,ult:G.ultUses,final:G.survivedFinal,early600:G.mode==='early'&&P.bounty>=EARLY_SETTLE_MIN?1:0,
    settle:(G.mode==='settle'||G.mode==='last')&&winner===P?1:0, reach800:G.reached800||P.bounty>=SETTLE_BOUNTY?1:0 };
  const before={...S.q.p};
  for(const id of S.q.slots){ const q=QD.find(x=>x.id===id); if(!q||S.q.done[id]) continue; S.q.p[id]=q.mx?Math.max(S.q.p[id]||0,ms[q.k]||0):(S.q.p[id]||0)+(ms[q.k]||0); }
  const qrows=S.q.slots.map(id=>QD.find(x=>x.id===id)).filter(q=>q&&(S.q.p[q.id]||0)!==(before[q.id]||0))
    .map(q=>{ const v=Math.min(q.g,S.q.p[q.id]); return `<div class="r"><span>${v>=q.g?'✅':'📋'} ${q.t}</span><b>${v}/${q.g}</b></div>`; }).join('');
  save();
  const title=G.mode==='settle'?(winner===P?'🏦 結算成功!賞金王':'🏦 '+esc(winner.name)+' 完成結算')
    :G.mode==='last'?(winner===P?'⭕ 最後存活!決戰奪冠':'⭕ '+esc(winner.name)+' 最後存活奪冠')
    :G.mode==='early'?'💰 立即結算賞金'
    :(rank===1?'👑 賞金王!':'賞金結算');
  const modeTxt=G.mode==='settle'?(winner===P?'你賞金達 $'+SETTLE_BOUNTY+' 並在中央結算中圈守住 '+SETTLE_HOLD+' 秒':esc(winner.name)+' 賞金達 $'+SETTLE_BOUNTY+' 並在中央結算中圈守住 '+SETTLE_HOLD+' 秒,你名列第 '+rank)
    :G.mode==='last'?(winner===P?'決戰圈最後 1 名存活者,立即結算奪冠(不要求 $'+SETTLE_BOUNTY+')':esc(winner.name)+' 是決戰圈最後 1 名存活者並結算奪冠,你名列第 '+rank)
    :G.mode==='early'?'死亡時賞金達 $'+EARLY_SETTLE_MIN+' 門檻,中途離場立即結算'
    :'180 秒到,以賞金排名結算';
  $('#result').innerHTML=`<div class="panel"><h2>${title}</h2>
    <div class="rankbig">${rank===1?'👑':'🏆'} 第 ${rank} 名 <small>/ ${G.ents.length} 人</small></div>
    <div class="r"><span>🏦 結算方式</span><b>${modeTxt}</b></div>
    <div class="r"><span>💰 最終賞金</span><b>$${P.bounty}</b></div>
    <div class="r"><span>🟡 守圈進度</span><b>${P.hold.toFixed(1)} / ${SETTLE_HOLD} 秒</b></div>
    <div class="r"><span>擊倒 / 死亡</span><b>${P.kills} / ${P.deaths}</b></div>
    <div class="r"><span>🎯 擊倒通緝目標</span><b>${G.wantedKills} 次</b></div>
    <div class="r"><span>造成傷害</span><b>${Math.round(G.dealt)}</b></div>
    <div class="r"><span>金幣(賞金結算+擊倒${G.recover?' +死亡回本 '+G.recover:''})</span><b>+${coins} 🪙</b></div>
    <div class="r"><span>🎁 戰利品箱</span><b>×1(開箱抽角色經驗或金幣)</b></div>
    ${qrows?'<div class="r"><span>📋 每小時任務進度(到任務頁領取)</span></div>'+qrows:''}
    <div class="r"><span>賞金排名</span><b>${order.map((e,i)=>(i+1)+'.'+e.d.i+esc(e.name)+'💰$'+e.bounty).join('  ')}</b></div>
    <div class="row" style="justify-content:center"><button class="btn" id="again">再戰一場</button><button class="btn" id="tochest">🎁 去開箱</button><button class="btn" id="toshop">💰 賞金商店</button><button class="btn" id="home">返回大廳</button></div></div>`;
  $('#result').hidden=false;
  $('#again').onclick=startBattle;
  $('#tochest').onclick=()=>{ $('#result').hidden=true; $('#battle').hidden=true; render(); $('[data-t=chest]').click(); };
  $('#toshop').onclick=()=>{ $('#result').hidden=true; $('#battle').hidden=true; render(); $('[data-t=shop]').click(); };
  $('#home').onclick=()=>{ $('#result').hidden=true; $('#battle').hidden=true; render(); };
}
/* ---- 下載 / 複製遊戲檔案 ---- */
$('#dlFile').onclick=async()=>{
  try{
    const blob=new Blob([await buildStandaloneHTML()],{type:'text/html;charset=utf-8'});
    const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download='仇富者聯盟.html';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(a.href),2000);
    toast('已下載「仇富者聯盟.html」,單一檔案就能玩');
  }catch(e){ toast('讀不到 game.js / style.css,無法組單檔;請改用單檔版「仇富者聯盟.html」,或把三個檔案放在一起用'); }
};
$('#cpCode').onclick=async()=>{
  try{ await navigator.clipboard.writeText(await buildStandaloneHTML()); toast('程式碼已複製,貼到 .html 檔案就能玩'); }
  catch(e){ toast('複製失敗:讀不到 game.js / style.css 或瀏覽器不允許複製;請改用單檔版「仇富者聯盟.html」'); }
};
/* ---- 裝置版面選擇:電腦端/手機端真的切換版面(body.dev-*),選擇存進存檔,下次預選上次的 ---- */
const autoDevice = () => (matchMedia('(max-width:680px)').matches || matchMedia('(pointer:coarse)').matches) ? 'mobile' : 'desktop'; // 觸控/窄螢幕預選手機端,否則電腦端
const curDevice = () => S.device || autoDevice();
function applyDevice(){
  const d = curDevice();
  document.body.classList.toggle('dev-mobile', d==='mobile');
  document.body.classList.toggle('dev-desktop', d==='desktop');
  $$('[data-device]').forEach(b=>{ const on=b.dataset.device===d; b.classList.toggle('on',on); b.setAttribute('aria-pressed',on); });
}
function setDevice(d){ if (d!=='desktop'&&d!=='mobile') return; S.device=d; save(); applyDevice(); }
$$('[data-device]').forEach(b=>b.onclick=()=>setDevice(b.dataset.device)); // 填名字畫面與大廳切換共用,點了立即套用並存檔
addEventListener('resize',()=>{ if (!S.device) applyDevice(); }); // 還沒選過:旋轉/縮放時跟著裝置自動預選;選過就固定用存檔的
/* ---- 開場 / 改名 / 重置 ---- */
function askName(edit){
  applyDevice(); // 開填名字畫面時同步預選(上次選擇優先,沒選過依裝置)
  const ov=$('#start'), inp=$('#nm'); ov.hidden=false; inp.value=edit?S.name:'';
  $('#startTitle').textContent=edit?'修改遊戲名稱':'歡迎加入仇富者聯盟';
  $('#goCancel').hidden=!(edit&&S.name); setTimeout(()=>inp.focus(),50);
  const ok=()=>{ const v=inp.value.trim().slice(0,12); if(!v) return toast('請輸入遊戲名稱'); S.name=v; save(); ov.hidden=true; render(); };
  $('#go').onclick=ok; $('#goCancel').onclick=()=>{ ov.hidden=true; };
  inp.onkeydown=ev=>{ if(ev.key==='Enter') ok(); };
}
$('#pname').onclick=()=>askName(true);
$('#reset').onclick=()=>{ $('#resetModal').hidden=false; };
$('#resetNo').onclick=()=>{ $('#resetModal').hidden=true; };
$('#resetYes').onclick=()=>{
  store.remove(); S=newSave(); applyDevice(); $('#resetModal').hidden=true; // 重置後 device 回未選,依裝置自動預選
  $$('#tabs button').forEach(x=>x.classList.toggle('on',x.dataset.t==='lobby'));
  $$('.tab').forEach(t=>t.hidden=t.id!=='lobby');
  render(); askName(false); toast('帳號已重置');
};
if(DEBUG_UNLOCK_ALL) window.__QF_DEBUG={B,DEBUG_UNLOCK_ALL,isUnlocked,get S(){return S;},get G(){return G;},startBattle,skill1,skill2,superAtk,finishHammer,render,checkLeader800,showLeader800,update,draw,eliminate,respawn,zoneRadius,startFinal,finish,dealDamage,camTarget,XP_REQ,COIN_REQ,QD,winKey,winLeft,newQuests,rollChestReward,openChest,autoLockTarget,autoFire,save,autoDevice,curDevice,applyDevice,setDevice};
applyDevice(); // 先套版面再畫大廳:存檔有選擇用選擇,沒有依裝置預選
render();
if(!S.name) askName(false);
setInterval(()=>{ if(S.q.key!==winKey()) render(); else tickCd(); },1000); // 跨整點自動換任務(戰鬥中也一樣)
