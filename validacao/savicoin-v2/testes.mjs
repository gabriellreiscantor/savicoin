// Node 24. A rede e o cliente Supabase são substituídos antes de importar a função.
import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks,stripTypeScriptTypes} from 'node:module';
import {globSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {blocked, floating, settlement, simExit, budget, reserve} from '../../supabase/functions/engine-tick/lib/risk.ts';
import {montarGrade} from '../../supabase/functions/engine-tick/lib/grade.ts';
import {getPositionList,getLastClosedPnl} from '../../supabase/functions/engine-tick/lib/bybit-client.ts';
import {simulateFills,FEE} from '../../supabase/functions/engine-tick/lib/simfill.ts';
let handle, reply;
globalThis.Deno = {env:{get:()=>undefined},serve(fn){handle=fn}};
globalThis.fetch = async (url,opts)=>{
  assert.equal(url,"https://api.hyperliquid.xyz/info");
  return reply(JSON.parse(opts.body));
};
registerHooks({resolve(name,ctx,next){
  if(name.startsWith("https://esm.sh/@supabase/"))return {shortCircuit:true,url:"data:text/javascript,export const createClient=()=>globalThis.db"};
  return next(name,ctx);
}});
const {nativeReconcile,guardedClose,loadCreds}=await import('../../supabase/functions/engine-tick/lib/native-exec.ts');
await import('../../supabase/functions/engine-tick/index.ts');
const json = x=>Response.json(x);
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,a+" != "+b);
const leg={id:"m",symbol:"BTCUSDT",portfolio_id:"p",lado_hint:"long",lado:"long",ciclo_ativo:true,
  preco_medio:100,qtd_total:1,ciclo_origem:"sim",grade:[],ciclos:0,stops:0,so_usadas:0,
  last_tick_at:new Date(Math.floor(Date.now()/60000)*60000-60000).toISOString(),
  ciclo_iniciado_em:new Date(Date.now()-180000).toISOString(),funding_last_at:new Date().toISOString()};
const p={id:"p",ativo:true,capital_usd:1000,perda_dia:0,lucro_acumulado:0,taxas_acumuladas_usd:0,
  execucao_modo:"dry_run",dry_run:true,stop_loss_pct:3,perda_maxima_dia_usd:5,dia_atual:new Date().toISOString().slice(0,10)};
const creds={env:"mainnet",wallet_address:"simulado"};
function setup(legs=[leg],port=p){
  const rows=structuredClone({portfolios:[port],internal_config:[{key:"engine_tick_secret",value:"mock"}],
    moedas_estado:legs,moedas_config:legs.map(m=>({portfolio_id:"p",symbol:m.symbol,alavancagem:2,posicao:"long",estrategia:"teste",first_order_long_usd:100})),
    config_estrategias:[{estrategia:"teste",tp_pct:1,camadas:2,desvio_pct:1,mult_volume:1,mult_desvio:1}],
    ordens_log:[],eventos_log:[],tick_snapshot:[]});
  globalThis.db={rpc:async()=>({data:true}),from(k){
    let data=rows[k],patch;
    const result=()=>{if(patch)data.forEach(x=>Object.assign(x,patch));return {data:structuredClone(data)}};
    return {select(){return this},update(v){patch=v;return this},eq(key,v){data=data.filter(x=>x[key]===v);return this},
      single(){return {data:structuredClone(data[0])}},maybeSingle(){return this.single()},
      insert(v){data.push(structuredClone(v));return {}},upsert(v){data.push(v);return {}},then(resolve){resolve(result())}};
  }};
  reply=({type,req})=>{
    if(type==="allMids")return json({BTC:"100",ETH:"100"});
    if(type==="candleSnapshot"){
      const dt=Number.parseInt(req.interval)*60000,end=Math.floor(Date.now()/dt)*dt;
      return json(Array.from({length:201},(_,i)=>({t:end-(200-i)*dt,o:100,c:100,h:101.5,l:req.coin==="ETH"?96:99.9}))
        .filter(c=>c.t>=req.startTime));
    }
    throw Error("Chamada inesperada "+type);
  };
  return rows;
}
const tick=async()=> (await handle(new Request("https://local/",{headers:{"x-engine-secret":"mock"}}))).json();
test("Todos os módulos TypeScript passam pelo parser",()=>{
  const root=fileURLToPath(new URL("../../supabase/functions/engine-tick/",import.meta.url));
  const files=globSync("**/*.ts",{cwd:root});
  assert.ok(files.includes("index.ts"));
  for(const f of files)stripTypeScriptTypes(readFileSync(root+f,"utf8"));
});
test("Posição nativa não reaplica alavancagem",()=>near(floating({...leg,ciclo_origem:"native"},110,5),10));
test("Short adotado conserva sinal",()=>near(floating({...leg,lado:"short",ciclo_origem:"adopt_orphan"},108,3),-8));
test("Margem simulada recebe alavancagem uma vez",()=>near(floating(leg,110,5),50));
test("Stop prevalece quando alvo e stop cruzam na mesma vela",()=>{
 const f=simulateFills([{open:95,high:103,low:94,close:96}],"long",[{kind:"tp",price:101},{kind:"stop",price:97}]).fired;
 assert.deepEqual(f,[{kind:"stop",price:95}]);
});
test("Gap no short aumenta perda",()=>near(simulateFills([{open:110,high:111,low:99}],"short",[{kind:"stop",price:104}]).fired[0].price,110));
test("Taxas de base, camada e saída sobre valor negociado",()=>{
 const r=simExit({...leg,grade:[{executado:true,valor_usd:40}]},102,3,FEE);
 near(r.feeIn,180*FEE.taker+120*FEE.maker);near(r.feeOut,306*FEE.taker);near(r.net,6-r.feeIn-r.feeOut);
});
test("Perdas do dia não somem depois de ganhos",()=>{
 let a=settlement(p,-5);assert.ok(blocked(a));a=settlement({...p,...a},10);near(a.perda_dia,5);near(a.lucro_acumulado,5);
});
test("Pausa longa preservada",()=>{const date=new Date(Date.now()+172800000).toISOString();assert.equal(settlement({...p,pausado_ate:date},-6).pausado_ate,date)});
test("Grade completa reservada antes de abrir outro ativo",()=>{
 const g=montarGrade({firstOrderUsd:100,estrategia:{camadas:3,mult_volume:2}});
 const b=budget(p,[{...leg,grade:[{valor_usd:150}]}],new Map([["BTCUSDT",{alavancagem:2}]]),1000,false);
 near(b.free,750);assert.ok(reserve(b,g.totalUsd,2,3));assert.ok(!reserve(b,51,1,3));
});
test("Recusa stop desligado, valor inválido, saldo ausente",()=>{
 for(const a of [[1,1,0],[NaN,1,3],[1,0,1]])assert.ok(!reserve({free:10},...a));assert.ok(!reserve({free:NaN},10,1,1));
});
test("Sem segredo não executa",async()=>{setup();assert.equal((await handle(new Request("https://local/"))).status,401)});
test("Saúde sem acesso ao banco",async()=>{globalThis.db=null;assert.equal((await handle(new Request("https://local/?health=1"))).status,200)});
test("Tick completo preserva dois resultados e duas taxas de saída",async()=>{
 const r=setup([leg,{...leg,id:"e",symbol:"ETHUSDT"}]); const result=await tick();
 assert.ok(result.results[0].ok,JSON.stringify(result));
 assert.equal(r.ordens_log.length,2,JSON.stringify(r.eventos_log));assert.equal(r.ordens_log.filter(x=>x.tipo==="stop").length,1);
 near(r.portfolios[0].lucro_acumulado, -4-796*FEE.taker);near(r.portfolios[0].taxas_acumuladas_usd,396*FEE.taker);
 assert.ok(r.portfolios[0].pausado_ate);assert.ok(r.moedas_estado.every(x=>!x.recuperacao_ativa&&!x.ciclo_ativo));
});
test("Kill switch não impede saída de posição simulada",async()=>{const r=setup([leg],{...p,kill_switch:true});await tick();assert.equal(r.ordens_log[0].tipo,"tp")});
test("Sem simulação silenciosa de mainnet",async()=>{const r=setup([leg],{...p,execucao_modo:"mainnet",dry_run:false});await tick();assert.equal(r.ordens_log.length,0);assert.match(r.eventos_log[0].mensagem,/Mainnet/)});
test("Ciclo real nunca vira simulado",async()=>{const r=setup([{...leg,ciclo_origem:"native"}]);await tick();assert.equal(r.ordens_log.length,0);assert.equal(r.moedas_estado[0].ciclo_ativo,true)});
test("Lab não carrega credenciais",async()=>assert.equal(await loadCreds(null,{is_lab:true,execucao_modo:"mainnet",dry_run:false}),null));
test("HTTP 503 e JSON inválido não viram posição zerada",async()=>{
 for(const response of [new Response("erro",{status:503}),json({}),json({assetPositions:[{}]}),new Response("abc")]){
 reply=()=>response; await assert.rejects(()=>getPositionList(creds,leg.symbol));
 }
});
test("Fechamento não confirmado mantém posição e pausa",async()=>{
 const m={...leg,ciclo_origem:"native"};const r=setup([m]);reply=()=>json({});
 const port={...p};await guardedClose(db,port,[m],creds,"equity_guard");assert.ok(port.closePending);
 assert.equal(r.moedas_estado[0].ciclo_ativo,true);assert.ok(r.portfolios[0].kill_switch);
});
test("Somente entrada não comprova fechamento",async()=>{
 reply=()=>json([{coin:"BTC",time:2,dir:"Open Long",closedPnl:0,fee:1,feeToken:"USDC"}]);assert.equal(await getLastClosedPnl(creds,leg.symbol,"long",1),null);
});
test("Conciliação one-way apura fechamento líquido mesmo sem posição atual",async()=>{
 const m={...leg,ciclo_origem:"native"};const r=setup([m]);const port={...p};
 reply=({type})=>json(({clearinghouseState:{assetPositions:[]},meta:{universe:[{name:"BTC"}]},openOrders:[],
   userFillsByTime:["Open Long","Close Long"].map((dir,i)=>({coin:"BTC",dir,sz:1,px:100+i*10,closedPnl:i*10,fee:0.2,feeToken:"USDC",time:Date.now()}))})[type]);
 await nativeReconcile(db,port,m,{},creds);assert.equal(r.ordens_log.length,1,JSON.stringify(r.eventos_log));near(port.lucro_acumulado,9.6);near(port.taxas_acumuladas_usd,.4);near(r.ordens_log[0].preco,110);assert.ok(!r.moedas_estado[0].ciclo_ativo);
});

import vm from 'node:vm';
function simulator(){
 const elements={},ctx=new Proxy({createLinearGradient:()=>({addColorStop(){}})},{get:(obj,key)=>obj[key]??(()=>{})});
 const get=id=>elements[id]??=( {value:id==="asset"?"BTC":1000,clientHeight:200,clientWidth:400,
  getContext:()=>ctx,replaceChildren(){},insertRow:()=>({insertCell:()=>({})}),click(){}});
 const env=vm.createContext({window:{},document:{getElementById:get,querySelector:get,createElement:get},
   devicePixelRatio:2,AbortSignal,URL,Blob,setTimeout(){},clearTimeout(){},fetch:(...args)=>fetch(...args)});
 vm.runInContext(readFileSync(new URL("./Simulador.html",import.meta.url),"utf8").split("<script>")[1].split("</script>")[0],env);
 return {get,run:s=>vm.runInContext(s,env)};
}
test("O exemplo simula entradas, saídas e custos sem usar a rede",()=>{
 const {run,get}=simulator();assert.ok(run("result.closed>0 && result.paid>0 && result.curve.every(Number.isFinite)"));
 assert.match(get("source").textContent,/fictício/);get("capital").value=1500;get("capital").onchange();near(run("result.curve[0]"),1500);
 get("export").onclick();
});
test("CSV válido é importado e lacuna é recusada",async()=>{
 const {get,run}=simulator();
 const input={name:"data.csv",text:async()=>run('["timestamp,open,high,low,close",...sample().map(r=>[r.t,r.o,r.h,r.l,r.c].join(","))].join("\\n")')};
 await get("file").onchange({target:{files:[input]}});assert.match(get("source").textContent,/CSV local/);
 assert.throws(()=>run("dataCheck(sample().filter((_,i)=>i!==3))"),/intervalo/);
});
test("Monitor usa só endpoint público e interrompe em falha",async()=>{
 const {run,get}=simulator();
 reply=({type,req})=>{assert.equal(type,"candleSnapshot");return json(Array.from({length:960},(_,i)=>({t:req.startTime+900000*i,o:100,c:100,h:101,l:99})))};
 get("live").onclick();await new Promise(r=>setImmediate(r));assert.match(get("source").textContent,/Hyperliquid/);
 get("live").onclick();assert.ok(!run("watch"));reply=()=>{throw Error("rede")};get("live").onclick();await new Promise(r=>setImmediate(r));
 assert.ok(!run("watch"));assert.match(get("notice").textContent,/parou/);
});
test("Posição sem ciclo local bloqueia entrada e não dispara ordem",async()=>{
 const {checkUntracked}=await import("../../supabase/functions/engine-tick/lib/native-exec.ts");
 const r=setup();const port={...p};let n=0;
 reply=({type})=>{assert.equal(type,"clearinghouseState");n++;return json({assetPositions:[{position:{coin:"BTC",szi:"2",entryPx:"100"}}]})};
 await checkUntracked(db,port,[{...leg,ciclo_ativo:false}],creds);
 assert.ok(port.blockAdds);assert.equal(n,1);assert.equal(r.ordens_log.length,0);assert.match(r.eventos_log[0].mensagem,/sem ciclo/);
});
test("Fechamento parcial não comprova resultado integral",async()=>{
 reply=()=>json(["Open Long","Close Long"].map((dir,i)=>({coin:"BTC",dir,sz:2-i,px:100+i*10,closedPnl:i*10,fee:.1,feeToken:"USDC",time:2})));
 assert.equal(await getLastClosedPnl(creds,"BTCUSDT","long",1),null);
});
test("Entrada automática em dry-run sem dobrar após stop",async()=>{
 const r=setup([{...leg,ciclo_ativo:false,first_order:true,recuperacao_ativa:true}],{...p,funding_aware:false,filtro_tendencia_ativo:false});
 const fallback=reply;
 reply=body=>body.type==="candleSnapshot" ? json(Array.from({length:35},(_,i)=>({t:Math.floor(Date.now()/60000)*60000-(34-i)*60000,o:100,c:100,h:100.1,l:99.9}))) : fallback(body);
 await tick();assert.equal(r.ordens_log[0]?.tipo,"base",JSON.stringify(r.eventos_log));near(r.ordens_log[0].qtd,1);near(r.portfolios[0].taxas_acumuladas_usd,200*FEE.taker);
});

// Testes adicionais. As assinaturas são substituídas apenas no processo de teste.
import {bybitFetch,setLeverage} from '../../supabase/functions/engine-tick/lib/bybit-client.ts';
registerHooks({resolve(name,ctx,next){
  if(name==="./hl-sign.ts")return {shortCircuit:true,url:"data:text/javascript,export const signL1Action=()=>({mock:true})"};
  return next(name,ctx);
}});
test("updateLeverage envia margem isolada e nunca repete com cruzada",async t=>{
 const requests=[];
 t.mock.method(globalThis,'fetch',async (url,opts)=>{
   const body=JSON.parse(opts.body);
   if(url.endsWith('/info'))return json({universe:[{name:"BTC",szDecimals:5,maxLeverage:40}]});
   assert.equal(url,"https://api.hyperliquid-testnet.xyz/exchange");
   assert.deepEqual(body.signature,{mock:true});
   requests.push(body.action);
   return requests.length===1 ? json({status:"ok",response:{type:"default"}}) : json({status:"err",response:"rejeitada"});
 });
 const args={symbol:"BTCUSDT",leverage:3,positionIdx:0};
 const c={env:"testnet"};
 assert.equal((await setLeverage(c,args)).retCode,0);
 assert.notEqual((await setLeverage(c,args)).retCode,0);
 assert.notEqual((await setLeverage(c,{...args,leverage:2.5})).retCode,0);
 assert.equal(requests.length,2);
 for(const req of requests)assert.deepEqual(req,{type:'updateLeverage',asset:0,isCross:false,leverage:3});
});
const quoteRow=async()=> (await (await bybitFetch("mainnet","/v5/market/tickers?category=linear&symbol=BTCUSDT")).json()).result.list[0];
const contexts=rate=>[{universe:[{name:"ETH"},{name:"BTC"}]},[{funding:"0.03"},{funding:rate}]];
function fundingFixture(t,side,rate,minute=45,enabled=true){
 t.mock.timers.enable({apis:["Date"],now:Date.UTC(2026,11,18,12,minute)});
 const r=setup([{...leg,ciclo_ativo:false,first_order:true,lado_hint:side,lado:null}],{...p,funding_aware:enabled,filtro_tendencia_ativo:false});
 Object.assign(r.moedas_config[0],{posicao:side,first_order_short_usd:100});
 const fallback=reply;
 reply=body=>{
   if(body.type==="metaAndAssetCtxs")return typeof rate==="function"?rate():json(contexts(rate));
   if(body.type==="candleSnapshot"){
     const ms=parseInt(body.req.interval)*60000;
     return json(Array.from({length:35},(_,i)=>({t:Math.floor(Date.now()/ms)*ms-(34-i)*ms,o:100,c:100,h:100.1,l:99.9})));
   }
   return fallback(body);
 };
 return r;
}
for(const [side,rate,min,allowed] of [
 ["long",.0006,45,false],["short",-.0006,45,false],["long",-.0006,45,true],["short",.0006,45,true],
 ["long",.0005,45,true],["short",-.0005,45,true],["long",.0006,30,true],["long",0,45,true]
]){
 test("Funding "+side+" "+rate+" minuto "+min+" permite="+allowed,async t=>{
   const r=fundingFixture(t,side,String(rate),min);
   const result=await tick();assert.ok(result.results[0].ok);
   assert.equal(r.ordens_log.length,Number(allowed),JSON.stringify(r.eventos_log));
   assert.equal(r.tick_snapshot[0].funding_rate,rate);
   if(!allowed)assert.match(r.eventos_log.at(-1).mensagem,/abertura adiada · funding/);
 });
}
for(const [label,fail] of [
 ["HTTP 503",()=>new Response("temporário",{status:503})],
 ["rede",()=>{throw Error("offline")}],
 ["JSON corrompido",()=>new Response("{")],
 ["taxa vazia",()=>json(contexts("   "))],
 ["taxa nula",()=>json(contexts(null))],
 ["taxa malformada",()=>json(contexts("0.01%"))],
 ["booleano",()=>json(contexts(false))],
 ["ativo ausente",()=>json([{universe:[{name:"ETH"}]},[{funding:"0"}]])],
 ["contexto desalinhado",()=>json([{universe:[{name:"BTC"},{name:"SOL"}]},[{funding:1}]])],
 ["tempo esgotado",()=>{throw new DOMException("timeout","TimeoutError")}]
]){
 test("Funding indisponível ("+label+") preserva cotação e bloqueia entrada",async t=>{
   const r=fundingFixture(t,"long",fail);
   const q=await quoteRow();assert.equal(q.lastPrice,"100");assert.equal(q.fundingRate,null);assert.equal(q.nextFundingTime,null);
   await tick();assert.equal(r.ordens_log.length,0);assert.equal(r.tick_snapshot[0].price,100);
   assert.equal(r.tick_snapshot[0].funding_rate,null);assert.match(r.eventos_log.at(-1).mensagem,/Funding indisponível/);
 });
}
test("Virada da hora invalida uma consulta em trânsito",async t=>{
 fundingFixture(t,"long",()=>{t.mock.timers.tick(61000);return json(contexts("0.0001"))},59);
 const q=await quoteRow();assert.equal(q.fundingRate,null);assert.equal(q.lastPrice,"100");
});
test("Proteção de saída permanece ativa com funding fora do ar",async()=>{
 const r=setup([{...leg,last_tick_at:new Date(Math.floor(Date.now()/60000)*60000-60000).toISOString()}]);
 const f=reply;
 reply=body=>{if(body.type==="metaAndAssetCtxs")throw Error("offline");return f(body)};
 await tick();assert.equal(r.ordens_log[0].tipo,"tp");assert.equal(r.tick_snapshot[0].funding_rate,null);
});
test("Ticker com taxa real zero tem vencimento válido", async t=>{
 fundingFixture(t,"short","0");
 const q=await quoteRow();assert.equal(q.fundingRate,"0");assert.equal(Number(q.nextFundingTime)-Date.now(),900000);
});
test("Falha de updateLeverage impede envio da ordem inicial",async t=>{
 const {nativeOpenCycle}=await import("../../supabase/functions/engine-tick/lib/native-exec.ts");
 const r=setup();
 const sent=[];
 t.mock.method(globalThis,"fetch",async(url,opts)=>{
   const obj=JSON.parse(opts.body);
   if(obj.type==="clearinghouseState")return json({assetPositions:[]});
   if(obj.type==="meta")return json({universe:[{name:"BTC",szDecimals:5,maxLeverage:40}]});
   if(obj.type==="allMids")return json({BTC:"100"});
   sent.push(obj.action);
   return json({status:"err",response:"isolated unavailable"});
 });
 const out=await nativeOpenCycle(db,{...p,execucao_modo:"testnet",dry_run:false},
   {...leg,ciclo_ativo:false},{alavancagem:3},{tp_pct:1},"long",100,100,[],
   {...creds,env:"testnet"},{price:100,rate:0,next:Date.now()+900000});
 assert.equal(out,false);
 assert.deepEqual(sent,[{type:"updateLeverage",asset:0,isCross:false,leverage:3}]);
 assert.equal(r.ordens_log.length,0);
});
