"""Teste cronológico do protocolo. Python 3.10+ e apenas biblioteca padrão."""
import argparse, csv, gzip, json, math, hashlib
from datetime import datetime, timezone, timedelta
from pathlib import Path
from collections import namedtuple

PASTA=Path(__file__).resolve().parent
H=timedelta(hours=1)
ATIVOS={'BTC':5,'ETH':4,'SOL':2}
CAPITAL=10000
TAXA=0.00045
Bar=namedtuple('Bar','o h l c v funding event')
def utc(y,m,d=1):
    return datetime(y,m,d,tzinfo=timezone.utc)
def check(ok,reason):
    if not ok: raise ValueError(reason)
def ler(incluir_reserva):
    meta=json.loads((PASTA/'fontes.json').read_text())['arquivos']
    ds={a:{} for a in ATIVOS}
    for fname in ['historico.csv.gz']+(['reserva.csv.gz'] if incluir_reserva else []):
        p=PASTA/fname
        check(hashlib.sha256(p.read_bytes()).hexdigest()==meta[fname]['sha256'],'Hash divergente '+fname)
        with gzip.open(p,'rt') as f:
            for r in csv.DictReader(f):
                t=datetime.fromisoformat(r['utc'])
                a=r['ativo']
                x=Bar(*(float(r[k]) for k in ('open','high','low','close','volume','funding')),int(r['evento_ms']))
                check(all(map(math.isfinite,x)) and 0<x.l<=min(x.o,x.c)<=max(x.o,x.c)<=x.h
                      and x.v>0 and abs(x.funding)<=.005 and t not in ds[a] and
                      abs(t.timestamp()*1000-x.event)<1800000, f'Dado inválido {a} {t}')
                ds[a][t]=x
    start=utc(2024,10,3)
    end=utc(2026,3) if incluir_reserva else utc(2026,1)
    expected={start+i*H for i in range((end-start)//H)}
    for a in ds: check(set(ds[a])==expected,'Horas faltantes ou extras em '+a)
    return ds
def quantil(seq,p):
    v=sorted(seq)
    k=(len(v)-1)*p
    return v[int(k)]+(v[math.ceil(k)]-v[int(k)])*(k-int(k))
def exc(x):
    return max(x.h-x.o,x.o-x.l)/x.o
def calibrar(d,start):
    rows=[d[start-i*H] for i in range(1,2161)]
    return quantil(map(exc,rows),.98), quantil((x.v for x in rows),.90)
def sinal(x,limites):
    e,v=limites
    if x.h==x.l or exc(x)<e or x.v<v: return 0
    loc=(x.c-x.l)/(x.h-x.l)
    if x.o-x.l>x.h-x.o and loc>=.6: return 1
    if x.h-x.o>x.o-x.l and loc<=.4: return -1
    return 0
def salvar(nome,linhas):
    if not linhas: return
    with (PASTA/nome).open('w',newline='') as f:
        writer=csv.DictWriter(f,fieldnames=linhas[0].keys())
        writer.writeheader()
        writer.writerows(linhas)
def simular(ds,start,end,bloco,mult,limits):
    t=start
    saldo=peak=CAPITAL
    dd=dd_extremo=0.
    operacoes=[]
    spread=mult*.0001
    slip=mult*.0003
    custo=spread+slip
    while t+14*H<end:
        candidatos=[]
        for a,d in ds.items():
            side=sinal(d[t],limits[a])
            if side:
                candidatos.append((-exc(d[t])/limits[a][0],a,side))
        if not candidatos:
            t+=H
            continue
        _,a,s=min(candidatos)
        d=ds[a]; ini=t+2*H; fim=t+14*H
        op=d[ini].o; cl=d[fim].o
        pin=op*(1+s*custo); pout=cl*(1-s*custo)
        scale=10**ATIVOS[a]
        q=math.floor(saldo*.25/max(op,pin)*scale)/scale
        check(q*pin>=10,'Abaixo do mínimo modelado')
        fee=q*(pin+pout)*TAXA
        spread_usd=q*(op+cl)*spread
        slip_usd=q*(op+cl)*slip
        gross=q*s*(cl-op)
        funding=0.
        late=0
        for i in range(12):
            k=ini+i*H
            x=d[k]
            # Extremo adverso vs pico dos fechamentos anteriores. Não é DD tick a tick.
            mark=x.l if s>0 else x.h
            worst=saldo+q*s*(mark-pin)-q*pin*TAXA+funding
            dd_extremo=min(dd_extremo,worst/peak-1)
            check((pin+s*(mark-pin)+funding/q-pin*TAXA)>mark*.1,'Revisar hipótese de margem')
            nxt=d[k+H]
            funding-=s*q*nxt.o*nxt.funding
            late+=int(nxt.event-(k+H).timestamp()*1000>10000)
            mtm=saldo+q*s*(x.c-pin)-q*pin*TAXA+funding
            peak=max(peak,mtm)
            dd=min(dd,mtm/peak-1)
        net=gross-fee-spread_usd-slip_usd+funding
        check(abs(net-(s*q*(pout-pin)-fee+funding))<1e-8,'Custos não reconciliados')
        saldo+=net
        peak=max(peak,saldo)
        dd=min(dd,saldo/peak-1)
        dd_extremo=min(dd_extremo,dd)
        operacoes.append(dict(bloco=bloco,cenario='base' if mult==1 else 'estresse',ativo=a,
            lado='long' if s==1 else 'short',sinal_utc=t.isoformat(),entrada_utc=ini.isoformat(),
            saida_utc=fim.isoformat(),quantidade=q,preco_entrada=pin,preco_saida=pout,bruto=gross,
            taxa=fee,spread=spread_usd,slippage=slip_usd,funding=funding,liquido=net,saldo=saldo,
            eventos_atrasados=late))
        t=fim
    sums={key:math.fsum(x[key] for x in operacoes) for key in ['bruto','taxa','spread','slippage','funding','liquido']}
    check(abs(sums['liquido']+CAPITAL-saldo)<1e-7,'Livro não fecha')
    return dict(bloco=bloco,cenario='base' if mult==1 else 'estresse',inicio=start.date(),fim_exclusivo=end.date(),
                operacoes=len(operacoes),retorno_pct=100*(saldo/CAPITAL-1),dd_pct=100*dd,
                dd_extremo_pct=100*dd_extremo,**sums),operacoes
def main(include):
    ds=ler(include)
    marcos=[utc(2025,m) for m in range(1,13,2)]+[utc(2026,1),utc(2026,3)]
    resumo=[]; trades=[]; calib=[]
    for i in range(7 if include else 6):
        inicio,fim=marcos[i:i+2]
        nome='WF'+str(i+1) if i<6 else 'Hold-out'
        lim={a:calibrar(ds[a],inicio) for a in ATIVOS}
        for a,(e,v) in lim.items():
            calib.append(dict(bloco=nome,ativo=a,inicio_treino=(inicio-2160*H).date(),fim_exclusivo=inicio.date(),excursao=e,volume=v))
        for mult in (1,2):
            row,ops=simular(ds,inicio,fim,nome,mult,lim)
            resumo.append(row);trades.extend(ops)
            print('%8s %9s %3d negócios   %+8.4f%%  DD %+.3f%%'%(nome,row['cenario'],row['operacoes'],row['retorno_pct'],row['dd_pct']))
    for sc in ['base','estresse']:
        wf=[x for x in resumo if x['bloco'].startswith('WF') and x['cenario']==sc]
        comp=math.prod(1+x['retorno_pct']/100 for x in wf)-1
        print(sc, 'WF composto %+.5f%%'%(100*comp),sum(x['operacoes'] for x in wf),'negócios',sum(x['retorno_pct']>0 for x in wf),'blocos positivos')
    tag='' if include else '_wf'
    salvar('blocos'+tag+'.csv',resumo)
    salvar('operacoes'+tag+'.csv',trades)
    salvar('limiares'+tag+'.csv',calib)
if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--holdout',action='store_true',help='Incluir também os últimos dois meses')
    main(parser.parse_args().holdout)
