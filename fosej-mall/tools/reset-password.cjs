'use strict';
// 운영 PC에서 직접 비밀번호를 바꾸는 도구 (메일 설정 전이거나 관리자 암호를 잊었을 때).
// 사용: 쇼핑몰 서버를 끈 뒤, 쇼핑몰 폴더에서
//   FOSEJ_VAULT_PASSWORD='장부 비밀번호' node tools/reset-password.cjs
// 이메일과 새 비밀번호를 묻습니다. 입력한 비밀번호는 화면에 보이지 않고, 장부에는 되돌릴 수 없는 형태로만 저장됩니다.
const path=require('node:path'),net=require('node:net'),readline=require('node:readline');
const APP=path.resolve(__dirname,'..'),DIR=process.env.FOSEJ_DATA_DIR||path.join(APP,'data');
function serverRunning(){return new Promise(r=>{const s=net.connect({host:'127.0.0.1',port:8080},()=>{s.destroy();r(true);});s.on('error',()=>r(false));s.setTimeout(1500,()=>{s.destroy();r(false);});});}
function ask(q,hidden=false){return new Promise(res=>{const rl=readline.createInterface({input:process.stdin,output:process.stdout,terminal:true});
 if(hidden){rl._writeToOutput=function(s){if(s.includes(q))rl.output.write(s);else rl.output.write('');};}
 rl.question(q,a=>{rl.close();if(hidden)process.stdout.write('\n');res(a);});});}
(async()=>{
 if(!process.env.FOSEJ_VAULT_PASSWORD){console.error('장부 비밀번호(FOSEJ_VAULT_PASSWORD)가 필요합니다.');process.exit(1);}
 if(!process.env.FOSEJ_DATA_DIR&&await serverRunning()){console.error('쇼핑몰 서버가 켜져 있습니다. 장부를 한 곳에서만 쓰도록 서버를 먼저 끈 뒤 다시 실행해 주세요.');process.exit(1);}
 const {createStore}=require(path.join(APP,'community-store.cjs'));const store=createStore(DIR);
 const email=(await ask('비밀번호를 바꿀 계정의 이메일: ')).trim();
 const p1=await ask('새 비밀번호(10자 이상): ',true),p2=await ask('새 비밀번호 확인: ',true);
 if(p1!==p2){console.error('두 비밀번호가 같지 않습니다. 바꾸지 않았습니다.');process.exit(1);}
 try{const r=store.resetPasswordOffline(email,p1);console.log((r.role==='owner'?'최종 관리자':'회원')+' 계정의 비밀번호를 바꿨습니다. 서버를 다시 켜고 새 비밀번호로 로그인해 주세요.');}
 catch(e){console.error('바꾸지 못했습니다: '+e.message);process.exit(1);}
})();
