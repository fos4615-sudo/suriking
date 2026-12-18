const {Client}=require('pg');const fs=require('fs');
const log=[];const ok=(l,c,d='')=>log.push((c?'PASS ':'FAIL ')+l+(c?'':' :: '+d));
(async()=>{
 const admin=new Client({host:'/tmp',port:54329,user:'postgres',database:'postgres'});await admin.connect();
 await admin.query('drop database if exists t');await admin.query('create database t');await admin.end();
 const db=new Client({host:'/tmp',port:54329,user:'postgres',database:'t'});await db.connect();
 await db.query(fs.readFileSync('prelude.sql','utf8'));
 const schema=fs.readFileSync(process.argv[2],'utf8');await db.query(schema);await db.query(schema);ok('스키마 2회 실행(재실행 안전)',true);
 ok('기본값: FJ 보상 꺼짐',(await db.query("select fosej_rewards_on() v")).rows[0].v===false);
 await db.query("update app_settings set value='{\"enabled\":true}' where key='rewards'"); // 보상 로직 시험용으로 잠시 켬
 // products seed
 await db.query("insert into products(id,name,url) values ('p1','상품1','https://a.kr/1'),('p2','상품2','https://a.kr/2')");
 const as=async(uid,sql,args=[])=>{await db.query('begin');try{await db.query("select set_config('request.jwt.claim.sub',$1,true)",[uid||'']);await db.query('set local role '+(uid?'authenticated':'anon'));const r=await db.query(sql,args);await db.query('commit');return r.rows[0]&&Object.values(r.rows[0])[0];}catch(e){await db.query('rollback');throw e;}};
 const err=async(f)=>{try{await f();return null;}catch(e){return e.message;}};
 const signup=async(email,name,consent=true,confirm=true)=>{const r=await db.query("insert into auth.users(email,raw_user_meta_data,email_confirmed_at) values ($1,$2,$3) returning id",[email,{name,consent:String(consent)},confirm?new Date():null]);return r.rows[0].id;};
 let e=await err(()=>signup('x@t.kr','X',false));ok('동의 없으면 가입 거부',e&&/동의/.test(e),e);
 const A=await signup('a@t.kr','회원A',true,false);
 let st=await as(A,'select fosej_state()');ok('인증 전: 보너스 없음',st.me.balance===0,JSON.stringify(st.me));
 await db.query("update auth.users set email_confirmed_at=now() where id=$1",[A]);
 st=await as(A,'select fosej_state()');ok('메일 인증 후 가입 보너스 1차 10,000',st.me.balance===10000&&st.me.pendingSignupBonus===10000,JSON.stringify(st.me));
 await db.query("update auth.users set email_confirmed_at=now() where id=$1",[A]);
 st=await as(A,'select fosej_state()');ok('보너스 중복 없음',st.me.balance===10000);
 // direct table access blocked
 e=await err(()=>as(A,'select count(*) from profiles'));ok('회원이 표 직접 읽기 불가',!!e,e);
 e=await err(()=>as(A,"update profiles set balance=999999 where id=auth.uid()"));ok('회원이 잔액 직접 수정 불가',!!e,e);
 e=await err(()=>as(A,"select fosej_transfer(auth.uid(),1000,'x')"));ok('회원이 내부 이체 함수 호출 불가',!!e,e);
 e=await err(()=>as(A,"select fosej_make_owner('a@t.kr')"));ok('회원이 관리자 지정 불가',!!e,e);
 e=await err(()=>as(null,'select fosej_attend()'));ok('비로그인 출석 불가',!!e,e);
 // attendance
 let r=await as(A,'select fosej_attend()');ok('출석 10 FJ',r.amount===10&&r.streak===1,JSON.stringify(r));
 r=await as(A,'select fosej_attend()');ok('같은 날 출석 1회',r.amount===0);
 // streak: insert past 6 days manually
 const S7=await signup('s7@t.kr','연속');
 for(let i=6;i>=1;i--){await db.query("insert into transfers(user_id,amount,title,kind,day) values ($1,10,'출석 보상','attendance',fosej_today()-$2::int)",[S7,i]);}await db.query("update profiles set balance=balance+60 where id=$1",[S7]);
 r=await as(S7,'select fosej_attend()');ok('7일 연속 보너스 30',r.amount===40&&r.streak===7,JSON.stringify(r));
 // review
 const q='00000000-0000-4000-8000-000000000001';
 e=await err(()=>as(A,"select fosej_add_review('nope',5,'좋아요',$1)",[q]));ok('없는 상품 상품평 거부',e&&/상품/.test(e),e);
 e=await err(()=>as(A,"select fosej_add_review('p1',6,'좋아요',$1)",[q]));ok('별점 범위',!!e);
 const b0=(await as(A,'select fosej_state()')).me.balance;
 r=await as(A,"select fosej_add_review('p1',5,'좋아요',$1)",[q]);ok('상품평 보상 10',r.reward===10,JSON.stringify(r));
 st=await as(A,'select fosej_state()');ok('첫 상품평에 가입 보너스 2차 10,000',st.me.balance===b0+10010&&st.me.pendingSignupBonus===0,st.me.balance-b0);
 r=await as(A,"select fosej_add_review('p1',5,'좋아요',$1)",[q]);ok('같은 요청 중복 처리',r.duplicate===true);
 e=await err(()=>as(A,"select fosej_add_review('p1',4,'또',$1)",['00000000-0000-4000-8000-000000000002']));ok('같은 상품 두 번 불가',e&&/이미/.test(e),e);
 let lst=await as(null,"select fosej_reviews('p1')");ok('비로그인 상품평 목록(이름 가림)',lst.count===1&&lst.items[0].authorName==='회**',JSON.stringify(lst.items[0]));
 await as(A,"select fosej_remove_review($1)",[r.id]);
 r=await as(A,"select fosej_add_review('p1',4,'다시',$1)",['00000000-0000-4000-8000-000000000003']);ok('삭제 후 재작성은 보상 없음',r.reward===0&&r.rewardReason==='already-paid',JSON.stringify(r));
 // owner
 const O=await signup('owner@t.kr','관리자');
 e=await err(()=>as(O,"select fosej_admin_member_status($1,'suspended')",[A]));ok('일반 회원은 관리 기능 불가',e&&/최종 관리자/.test(e),e);
 const msg=(await db.query("select fosej_make_owner('owner@t.kr') m")).rows[0].m;ok('SQL Editor로 관리자 지정',/지정/.test(msg));
 st=await as(O,'select fosej_state()');ok('관리자: 보너스 회수·권한',st.me.role==='owner'&&st.me.balance===0&&st.permissions.canManage===true,JSON.stringify(st.me));
 ok('관리자는 회원 이메일 보임',st.members.some(m=>m.email==='a@t.kr'));
 const pub=await as(null,'select fosej_state()');ok('비로그인: 이메일 안 보임·이름 가림',!JSON.stringify(pub).includes('a@t.kr')&&pub.members.every(m=>/\*/.test(m.name)),JSON.stringify(pub.members));
 const other=await signup('b@t.kr','회원B');const sb=await as(other,'select fosej_state()');ok('다른 회원 이메일·거래 안 보임',!JSON.stringify(sb).includes('a@t.kr')&&sb.transfers.every(t=>t.userId===other),'');
 let vs=await as(O,'select fosej_visit_stats(7)').catch(e=>({err:e.message}));ok('방문통계: 관리자 조회(일별 7줄·오늘 방문자)',vs.daily&&vs.daily.length===7&&vs.daily[0].day&&typeof vs.today.visitors==='number',JSON.stringify(vs).slice(0,300));
 e=await err(()=>as(O,'select fosej_attend()'));ok('관리자 출석 보상 없음',e&&/최종 관리자/.test(e));
 // redemption
 e=await err(()=>as(A,'select fosej_request_redemption(5000)'));ok('교환 닫힘',e&&/열려 있지/.test(e),e);
 e=await err(()=>as(O,'select fosej_admin_configure_redeem(true,100000,false)'));ok('예산 확인 체크 필요',e&&/확보/.test(e));
 await as(O,'select fosej_admin_configure_redeem(true,7000,true)');
 e=await err(()=>as(A,'select fosej_request_redemption(4000)'));ok('최소 5,000',e&&/5,000/.test(e));
 const bal1=(await as(A,'select fosej_state()')).me.balance;
 r=await as(A,'select fosej_request_redemption(5000)');ok('교환 신청 차감',(await as(A,'select fosej_state()')).me.balance===bal1-5000);
 e=await err(()=>as(A,'select fosej_request_redemption(5000)'));ok('월 예산 초과 거부',e&&/예산/.test(e),e);
 e=await err(()=>as(O,'select fosej_admin_configure_redeem(true,1000,true)'));ok('사용액보다 낮은 예산 거부',e&&/낮게/.test(e),e);
 st=await as(O,'select fosej_state()');ok('관리자 교환 목록',st.rewards.adminRedemptions.length===1&&st.rewards.adminRedemptions[0].userName==='회원A');
 e=await err(()=>as(O,"select fosej_admin_review_redemption($1,'reject','')",[r.id]));ok('메모 필수',!!e);
 await as(O,"select fosej_admin_review_redemption($1,'reject','재고 부족')",[r.id]);ok('반려 시 FJ 반환',(await as(A,'select fosej_state()')).me.balance===bal1);
 e=await err(()=>as(O,"select fosej_admin_review_redemption($1,'fulfill','x')",[r.id]));ok('이미 처리된 신청',e&&/이미/.test(e));
 // suspend
 await as(O,"select fosej_admin_member_status($1,'suspended')",[A]);
 e=await err(()=>as(A,'select fosej_attend()'));ok('정지 회원 이용 불가',e&&/활동 중/.test(e),e);
 st=await as(A,'select fosej_state()');ok('정지 회원 me 없음',st.me===null);
 e=await err(()=>as(O,"select fosej_admin_member_status($1,'suspended')",[O]));ok('관리자 본인 정지 불가',!!e);
 // board
 const BA=await signup('ba@t.kr','게시자');
 const png=Buffer.from('89504e470d0a1a0a0000000d49484452','hex').toString('base64');
 const txt=Buffer.from('안녕하세요 자료입니다').toString('base64');
 e=await err(()=>as(null,"select fosej_board_add('제목','본문','[]',gen_random_uuid())"));ok('게시판: 비로그인 글쓰기 불가',!!e);
 const rq='00000000-0000-4000-8000-0000000000b1';
 r=await as(BA,"select fosej_board_add('공지','본문 내용',$1::jsonb,$2)",[JSON.stringify([{name:'a.png',base64:png},{name:'메모.txt',base64:txt}]),rq]);ok('게시판: 글+첨부 2개 등록',!!r.id,JSON.stringify(r));
 const pid=r.id;r=await as(BA,"select fosej_board_add('공지','본문 내용','[]',$1)",[rq]);ok('게시판: 같은 요청 중복 방지',r.duplicate===true&&r.id===pid);
 e=await err(()=>as(BA,"select fosej_board_add('x','y',$1::jsonb,gen_random_uuid())",[JSON.stringify([{name:'a.exe',base64:txt}])]));ok('게시판: 허용 안 된 형식 거부',e&&/PDF/.test(e),e);
 e=await err(()=>as(BA,"select fosej_board_add('x','y',$1::jsonb,gen_random_uuid())",[JSON.stringify([{name:'fake.png',base64:txt}])]));ok('게시판: 이름만 바꾼 파일 거부',e&&/일치하지/.test(e),e);
 e=await err(()=>as(BA,"select fosej_board_add('x','y',$1::jsonb,gen_random_uuid())",[JSON.stringify([1,2,3,4].map(i=>({name:i+'.txt',base64:txt})))]));ok('게시판: 첨부 4개 거부',e&&/3개/.test(e));
 const big=Buffer.alloc(2100000,65).toString('base64');e=await err(()=>as(BA,"select fosej_board_add('x','y',$1::jsonb,gen_random_uuid())",[JSON.stringify([{name:'big.txt',base64:big}])]));ok('게시판: 2MB 초과 거부',e&&/2MB/.test(e),e);
 const cntPosts=(await db.query('select count(*)::int n from board_posts')).rows[0].n;ok('게시판: 실패한 글은 남지 않음',cntPosts===1,cntPosts);
 let lst2=await as(null,'select fosej_board_list()');ok('게시판: 비로그인 목록(이름 가림·첨부 정보)',lst2.length===1&&lst2[0].authorName==='게**'&&lst2[0].files.length===2&&!JSON.stringify(lst2).includes('base64'),JSON.stringify(lst2[0]).slice(0,200));
 const fid=lst2[0].files.find(f=>f.name==='메모.txt').id;let fl=await as(null,"select fosej_board_file($1,$2)",[pid,fid]);ok('게시판: 첨부 내려받기 원본 일치',Buffer.from(fl.base64.replace(/\s/g,''),'base64').toString()==='안녕하세요 자료입니다');
 let v1=await as(null,"select fosej_board_view($1,'viewer-aaaaaaaaaaaaaaaa')",[pid]);let v2=await as(null,"select fosej_board_view($1,'viewer-aaaaaaaaaaaaaaaa')",[pid]);let v3=await as(null,"select fosej_board_view($1,'viewer-bbbbbbbbbbbbbbbb')",[pid]);
 ok('게시판: 조회수 30분 중복 제외',v1.views===1&&v1.counted&&v2.counted===false&&v3.views===2,JSON.stringify([v1,v2,v3]));
 const Bm=await signup('bm@t.kr','다른회원');e=await err(()=>as(Bm,"select fosej_board_remove($1)",[pid]));ok('게시판: 남의 글 삭제 불가',e&&/작성자/.test(e));
 e=await err(()=>as(BA,"select count(*) from board_posts"));ok('게시판: 표 직접 읽기 불가',!!e);
 r=await as(BA,"select fosej_board_edit($1,' 고친 제목 ','고친 본문')",[pid]);ok('게시판: 작성자 수정',!!r.edited&&!r.unchanged,JSON.stringify(r));
 lst2=await as(null,'select fosej_board_list()');ok('게시판: 수정 내용·수정 시각 표시',lst2[0].title==='고친 제목'&&lst2[0].body==='고친 본문'&&!!lst2[0].edited&&lst2[0].files.length===2,JSON.stringify(lst2[0]).slice(0,200));
 r=await as(BA,"select fosej_board_edit($1,'고친 제목','고친 본문')",[pid]);ok('게시판: 바뀐 것 없으면 이력 안 남김',r.unchanged===true);
 const rev=(await db.query('select title,body from board_post_revisions where post_id=$1 order by id',[pid])).rows;ok('게시판: 수정 전 내용 이력 보관',rev.length===1&&rev[0].title==='공지'&&rev[0].body==='본문 내용',JSON.stringify(rev));
 e=await err(()=>as(Bm,"select fosej_board_edit($1,'남의','글')",[pid]));ok('게시판: 남의 글 수정 불가',e&&/작성자/.test(e),e);
 e=await err(()=>as(null,"select fosej_board_edit($1,'a','b')",[pid]));ok('게시판: 비로그인 수정 불가',!!e);
 e=await err(()=>as(BA,"select fosej_board_edit($1,'','b')",[pid]));ok('게시판: 빈 제목 거부',e&&/길이/.test(e),e);
 e=await err(()=>as(BA,"select count(*) from board_post_revisions"));ok('게시판: 수정 이력 직접 읽기 불가',!!e);
 r=await as(O,"select fosej_board_edit($1,'관리자 수정','관리자 본문')",[pid]);ok('게시판: 최종 관리자 수정 가능',!!r.edited,JSON.stringify(r));

 await as(BA,"select fosej_board_remove($1)",[pid]);lst2=await as(null,'select fosej_board_list()');ok('게시판: 작성자 삭제 후 목록에서 사라짐',lst2.length===0);
 e=await err(()=>as(null,"select fosej_board_file($1,$2)",[pid,fid]));ok('게시판: 삭제된 글 첨부 접근 불가',!!e);
 // visit stats
 const vA='a'.repeat(32),sA='b'.repeat(32),vB='c'.repeat(32),sB='d'.repeat(32);
 await as(null,"select fosej_track($1,$2,'shop','www.google.com')",[vA,sA]);await as(null,"select fosej_track($1,$2,'product/abc123',null)",[vA,sA]);
 await as(BA,"select fosej_track($1,$2,'board','suriking.kr')",[vB,sB]);
 await as(null,"select fosej_track('bad','bad','shop',null)");await as(null,"select fosej_track($1,$2,'<script>',null)",[vA,sA]);
 for(let i=0;i<8;i++)await as(null,"select fosej_track($1,$2,'shop',null)",[vB,'e'.repeat(32)]);
 const hits=(await db.query('select count(*)::int n from site_hits')).rows[0].n;ok('방문기록: 잘못된 값 무시·10초 5회 제한',hits===3+5,hits);
 const raw=(await db.query("select visitor,route,ref from site_hits order by id limit 3")).rows;ok('방문기록: ID는 해시로만, 화면 이름 정리',raw.every(r=>r.visitor.length===64&&r.visitor!==vA)&&raw[1].route==='product'&&raw[0].ref==='www.google.com'&&raw[2].ref===null,JSON.stringify(raw));
 e=await err(()=>as(BA,'select fosej_visit_stats(7)'));ok('방문통계: 일반 회원 조회 불가',e&&/최종 관리자/.test(e),e);
 e=await err(()=>as(null,'select count(*) from site_hits'));ok('방문통계: 표 직접 읽기 불가',!!e);
 // ledger chain
 let pf=await as(null,'select fosej_ledger_proof(true)');
 const nT=(await db.query('select count(*)::int n from transfers')).rows[0].n;
 ok('해시 연결: 모든 거래 연결·검증 통과',pf.verified===true&&pf.records===nT&&pf.chain.length===nT,JSON.stringify({v:pf.verified,r:pf.records,nT,p:pf.problem}));
 ok('검증 자료에 개인정보 없음',!JSON.stringify(pf).includes('@')&&!JSON.stringify(pf).includes(A),'');
 const crypto=require('crypto');let last='0'.repeat(64),linkOk=true;for(const c of pf.chain){const h=crypto.createHash('sha256').update(c.prev+'|'+c.seq+'|'+c.entry).digest('hex');if(c.prev!==last||h!==c.hash)linkOk=false;last=c.hash;}
 ok('브라우저와 같은 방식으로 연결 재계산 일치',linkOk&&last===pf.head.hash);
 e=await err(()=>db.query("update transfers set amount=amount+1 where id=(select id from transfers limit 1)"));ok('거래 기록 수정 차단(관리자 SQL도)',e&&/고칠 수 없습니다/.test(e),e);
 e=await err(()=>db.query("update ledger_chain set hash='x' where seq=1"));ok('연결 기록 수정 차단',!!e);
 e=await err(()=>db.query("delete from ledger_chain where seq=1"));ok('연결 기록 삭제 차단',!!e);
 await db.query('alter table transfers disable trigger fosej_transfer_no_update');await db.query("update transfers set title=title||' ' where id=(select transfer_id from ledger_chain where seq=2)");await db.query('alter table transfers enable trigger fosej_transfer_no_update');
 pf=await as(null,'select fosej_ledger_proof(false)');ok('보호를 끄고 몰래 고친 거래도 탐지',pf.verified===false&&/바뀐 거래/.test(pf.problem),pf.problem);
 await db.query('alter table transfers disable trigger fosej_transfer_no_update');await db.query("update transfers set title=rtrim(title) where id=(select transfer_id from ledger_chain where seq=2)");await db.query('alter table transfers enable trigger fosej_transfer_no_update');
 pf=await as(null,'select fosej_ledger_proof(false)');ok('원래대로 돌리면 다시 통과',pf.verified===true,pf.problem);
 const savedHead=pf.head;await as(A,"select fosej_visit('p1')").catch(()=>{});
 const pf2=await as(null,'select fosej_ledger_proof(true)');ok('보관 자료의 기록이 새 연결 안에 그대로 있음',pf2.chain[savedHead.seq-1].hash===savedHead.hash&&pf2.records>=savedHead.seq);
 // re-signup same email claims
 await db.query("delete from auth.users where id=$1",[A]);const A2=await signup('a@t.kr','회원A');ok('탈퇴 후 재가입 보너스 없음',(await as(A2,'select fosej_state()')).me.balance===0);
 pf=await as(null,'select fosej_ledger_proof(false)');ok('회원 계정 삭제로 지워진 거래도 알림',pf.verified===false&&pf.removed>0&&/지워진/.test(pf.problem),JSON.stringify(pf));
 // concurrency: two attends at once
 const C=await signup('c@t.kr','회원C');
 const c2=new Client({host:'/tmp',port:54329,user:'postgres',database:'t'});await c2.connect();
 const run=async(cl)=>{await cl.query('begin');await cl.query("select set_config('request.jwt.claim.sub',$1,true)",[C]);await cl.query('set local role authenticated');const x=await cl.query('select fosej_attend() r');await cl.query('commit');return x.rows[0].r;};
 const [x1,x2]=await Promise.all([run(db).catch(e=>({err:e.message})),run(c2).catch(e=>({err:e.message}))]);
 const cnt=(await db.query("select count(*)::int n from transfers where user_id=$1 and kind='attendance'",[C])).rows[0].n;ok('동시 출석 요청도 1회만',cnt===1,JSON.stringify([x1,x2,cnt]));
 await c2.end();
 // visit rewards
 const V=await signup('v@t.kr','방문자');
 r=await as(V,"select fosej_visit('p2')");ok('이동 리워드 100',r.amount===100,JSON.stringify(r));
 r=await as(V,"select fosej_visit('p2')");ok('같은 링크 하루 1회',r.amount===0&&r.reason==='duplicate');
 for(let i=0;i<12;i++)await db.query("insert into products(id,name,url) values ($1,$2,$3) on conflict do nothing",['v'+i,'상품v'+i,'https://v.kr/'+i]);
 let paid=0;for(let i=0;i<12;i++){const x=await as(V,"select fosej_visit($1)",['v'+i]);paid+=x.amount;}
 ok('하루 최대 10회(1,000 FJ)',paid===900,paid);
 st=await as(V,'select fosej_state()');ok('상태에 오늘 이동 리워드 표시',st.visitRewards.count===10&&st.visitRewards.earned===1000,JSON.stringify(st.visitRewards));
 r=await as(O,"select fosej_visit('p2')");ok('관리자는 이동 리워드 없음',r.amount===0&&r.reason==='owner');
 e=await err(()=>as(null,"select fosej_visit('p2')"));ok('비로그인 이동 리워드 불가',!!e);
 // rewards paused (실제 운영 기본값)
 await db.query("update app_settings set value='{\"enabled\":false}' where key='rewards'");
 const P=await signup('pz@t.kr','중지확인');let pst=await as(P,'select fosej_state()');ok('보상 중지: 가입 보너스 없음',pst.me.balance===0&&pst.me.pendingSignupBonus===0&&pst.rewardsPaused===true,JSON.stringify(pst.me));
 e=await err(()=>as(P,'select fosej_attend()'));ok('보상 중지: 출석 보상 안내',e&&/협의/.test(e),e);
 r=await as(P,"select fosej_add_review('p2',5,'좋음',$1)",['00000000-0000-4000-8000-0000000000c1']);ok('보상 중지: 상품평은 등록·보상 0',!!r.id&&r.reward===0&&r.rewardReason==='paused',JSON.stringify(r));
 r=await as(P,"select fosej_visit('p2')");ok('보상 중지: 이동 보상 0',r.amount===0&&r.reason==='paused');
 await db.query("update app_settings set value='{\"enabled\":true,\"monthlyBudget\":100000}' where key='redeem'");
 e=await err(()=>as(P,'select fosej_request_redemption(5000)'));ok('보상 중지: 상품권 교환 불가',e&&/시행하지 않습니다/.test(e),e);
 pst=await as(P,'select fosej_state()');ok('보상 중지: 잔액 그대로 0',pst.me.balance===0);
 // 거래 증명 메일
 const wtok='w'.repeat(40);const wh=require('crypto').createHash('sha256').update(wtok).digest('hex');
 await db.query("insert into app_settings(key,value) values('backup',$1) on conflict(key) do update set value=excluded.value",[{tokenHash:wh}]);
 const W1=await signup('w1@t.kr','증명일');const W2=await signup('w2@t.kr','증명이');
 r=await as(W1,'select fosej_witness_set(true)');ok('증명 메일: 참여 동의',r.witnessOpt===true);
 let ws=await as(W1,'select fosej_state()');ok('증명 메일: 내 상태에 표시',ws.me.witnessOpt===true);
 const anonq=async(sql,args)=>{await db.query('set role anon');try{return (await db.query(sql,args)).rows[0].v}finally{await db.query('reset role')}};
 e=await err(()=>anonq("select fosej_witness_pick($1,'2026-12-18') v",['x'.repeat(40)]));ok('증명 메일: 틀린 키 거부',e&&/백업 키/.test(e),e);
 const tday=(await db.query("select fosej_today()::text d")).rows[0].d,yday=(await db.query("select (fosej_today()-1)::text d")).rows[0].d;
 e=await err(()=>anonq("select fosej_witness_pick($1,$2::date) v",[wtok,tday]));ok('증명 메일: 마감 전(오늘)은 거부',e&&/마감/.test(e),e);
 await db.query('alter table ledger_chain disable trigger user');
 await db.query("update ledger_chain set created_at=((fosej_today()-1)::timestamp at time zone 'Asia/Seoul')+interval '10 hours' where seq in (select seq from ledger_chain order by seq limit 3)");
 await db.query('alter table ledger_chain enable trigger user');
 let pk=await anonq("select fosej_witness_pick($1,$2::date) v",[wtok,yday]);
 ok('증명 메일: 동의한 회원만 뽑힘',pk.recipients.length>=1&&pk.recipients.every(x=>x.email!=='w2@t.kr')&&pk.recipients.some(x=>x.email==='w1@t.kr'),JSON.stringify(pk.recipients));
 ok('증명 메일: 최대 5명·마감 해시',pk.recipients.length<=5&&/^[0-9a-f]{64}$/.test(pk.dayEnd.hash)&&pk.dayEnd.seq===3,JSON.stringify(pk.dayEnd));
 ok('증명 메일: 하루치 기록 목록(이름·이메일 없음)',pk.dayRecords.length===3&&pk.dayRecords.every(r=>r.seq&&r.time&&r.hash&&!('name' in r)&&!('email' in r))&&!JSON.stringify(pk.dayRecords).includes('@'),JSON.stringify(pk.dayRecords).slice(0,200));
 await anonq("select fosej_witness_record($1,$2::date,$3,$4,$5,'test') v",[wtok,yday,['h1'],pk.dayEnd.seq,pk.dayEnd.hash]);
 pk=await anonq("select fosej_witness_pick($1,$2::date) v",[wtok,yday]);ok('증명 메일: 같은 날 두 번 안 보냄',pk.alreadySent===true);
 let wl=await as(null,'select fosej_witness_log()');ok('증명 메일: 공개 기록(이메일 없음)',wl.sends.length===1&&!JSON.stringify(wl).includes('@'),JSON.stringify(wl));
 e=await err(()=>as(W1,"select count(*) from witness_sends"));ok('증명 메일: 표 직접 읽기 불가',!!e);
 e=await err(()=>as(W1,"select fosej_witness_pick('x',current_date)"));ok('증명 메일: 회원은 뽑기 호출 불가',!!e);
 r=await as(W1,'select fosej_witness_set(false)');ok('증명 메일: 참여 해제',r.witnessOpt===false);
 const neg=(await db.query('select count(*)::int n from profiles where balance<0')).rows[0].n;ok('음수 잔액 없음',neg===0);
 const sum=(await db.query('select bool_and(p.balance=coalesce(t.s,0)) ok from profiles p left join (select user_id,sum(amount) s from transfers group by 1) t on t.user_id=p.id')).rows[0].ok;ok('잔액 = 거래 합계',sum===true);
 console.log(log.join('\n'));console.log('PASS '+log.filter(l=>l.startsWith('PASS')).length+' / FAIL '+log.filter(l=>l.startsWith('FAIL')).length);await db.end();
})().catch(e=>{console.error('ERROR',e.message,e.where||'');process.exit(1);});
