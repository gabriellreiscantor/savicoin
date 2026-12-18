"""Verificação do livro e concentração. Não seleciona sinais nem faz otimização."""
from adicional import carregar
from avaliar import PASTA, H, check, salvar, ATIVOS, utc
from datetime import datetime
import csv, math, random, statistics

def linhas(nome):
    rows=[]
    for extra in ('','_extra'):
        with (PASTA/(nome+extra+'.csv')).open() as f:
            rows.extend(csv.DictReader(f))
    return rows
def perto(a,b):
    check(abs(float(a)-float(b))<1e-7,f'{a} diverge de {b}')
def verificar():
    data=carregar()
    blocks=linhas('blocos')
    trades=linhas('operacoes')
    thresholds=linhas('limiares')
    for l in thresholds:
        k=datetime.strptime(l['inicio_treino'],'%Y-%m-%d').date()
        start=utc(k.year,k.month,k.day)
        arr=[data[l['ativo']][start+i*H] for i in range(2160)]
        perto(l['excursao'],statistics.quantiles([max(abs(x.h-x.o),abs(x.l-x.o))/x.o for x in arr],n=100,method='inclusive')[97])
        perto(l['volume'],statistics.quantiles([x.v for x in arr],n=100,method='inclusive')[89])
    for b in blocks:
        rows=[r for r in trades if (r['cenario'],r['bloco'])==(b['cenario'],b['bloco'])]
        check(len(rows)==int(b['operacoes']),'Contagem')
        nav=10000.
        last=None
        for r in rows:
            a=r['ativo']
            d=data[a]
            t0,t1,t2=[datetime.fromisoformat(r[k+'_utc']) for k in ('sinal','entrada','saida')]
            check(t1==t0+2*H and t2==t1+12*H and (not last or last<=t0),'Cronologia')
            check(b['inicio']<=str(t0.date()) and str(t2.date())<b['fim_exclusivo'],'Vazamento')
            last=t2
            x=d[t0]
            m=next(i for i in thresholds if i['bloco']==r['bloco'] and i['ativo']==a)
            check(x.v>=float(m['volume']) and max(x.h-x.o,x.o-x.l)/x.o>=float(m['excursao']),'Quantis')
            side=1 if r['lado']=='long' else -1
            check(side*(2*x.o-x.l-x.h)>0 and side*(x.c-(x.l+x.h)/2)>=(x.h-x.l)*.1-1e-9,'Direção')
            drag=.0004 if b['cenario']=='base' else .0008
            entry=d[t1].o*(1+side*drag)
            exit=d[t2].o*(1-side*drag)
            qty=float(r['quantidade'])
            grid=10**ATIVOS[a]
            perto(qty,math.floor(.25*nav/max(d[t1].o,entry)*grid)/grid)
            fees=(entry+exit)*qty*.00045
            funding=-side*qty*math.fsum(x.o*x.funding for x in (d[t1+h*H] for h in range(1,13)))
            net=(exit-entry)*side*qty-fees+funding
            perto(net,r['liquido']);perto(funding,r['funding']);perto(fees,r['taxa'])
            nav+=net
            perto(nav,r['saldo'])
        perto((nav/10000-1)*100,b['retorno_pct'])
    print(len(blocks),'blocos com cenários e',len(trades),'registros reconciliados.')
    resumo=[]
    for tag,fn in [('Walk-forward',lambda s:s.startswith('WF')),('Hold-out',lambda s:s=='Hold-out'),
                   ('Extensão',lambda s:s.startswith('E')),('Total',lambda s:True)]:
        for scenario in ('base','estresse'):
            ss=[r for r in trades if r['cenario']==scenario and fn(r['bloco'])]
            br=[float(b['retorno_pct'])/100 for b in blocks if b['cenario']==scenario and fn(b['bloco'])]
            returns=[float(r['liquido'])/(float(r['saldo'])-float(r['liquido'])) for r in ss]
            best=max(returns)
            compounded=math.prod(1+v for v in returns)
            perto(math.prod(1+v for v in br),compounded)
            exclusion=compounded/(1+best)
            resumo.append(dict(periodo=tag,cenario=scenario,n=len(ss),positivo=sum(x>0 for x in br),
              blocos=len(br),composto_pct=100*(compounded-1),sem_melhor_pct=100*(exclusion-1),
              melhor_entrada=ss[returns.index(best)]['entrada_utc']))
            if tag=='Total':
                gen=random.Random(18122026)
                boot=sorted(100*(math.prod(1+x for x in gen.choices(br,k=len(br)))-1) for i in range(20000))
                print(scenario,'percentis 2,5 e 97,5 da reamostragem dos 12 blocos',round(boot[499],3),round(boot[19499],3))
    salvar('resumo.csv',resumo)
if __name__=='__main__':
    verificar()
