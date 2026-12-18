"""Extensão sem retreinar parâmetros sobre os resultados. Usa o simulador original."""
from avaliar import *
def carregar():
    ds=ler(True)
    arq=PASTA/'extensao.csv.gz'
    meta=json.loads((PASTA/'fontes.json').read_text())
    check(hashlib.sha256(arq.read_bytes()).hexdigest()==meta['arquivos'][arq.name]['sha256'],'Hash da extensão')
    with gzip.open(arq,'rt') as f:
        for r in csv.DictReader(f):
            t=datetime.fromisoformat(r['utc'])
            a=r['ativo']
            x=Bar(*(float(r[k]) for k in ('open','high','low','close','volume','funding')),int(r['evento_ms']))
            check(all(map(math.isfinite,x)) and 0<x.l<=min(x.o,x.c)<=max(x.o,x.c)<=x.h and x.v>0 and
                  abs(x.funding)<=.005 and t not in ds[a] and abs(t.timestamp()*1000-x.event)<1800000,'Dado inconsistente')
            ds[a][t]=x
    start=utc(2024,10,3);end=utc(2026,12,18)
    expected={start+i*H for i in range((end-start)//H)}
    for a in ds:check(set(ds[a])==expected,'Lacuna na extensão')
    return ds

def run():
    ds=carregar()
    marcos=[utc(2026,m) for m in [3,5,7,9,11]]+[utc(2026,12,18)]
    resumo=[]; trades=[];calib=[]
    for i,(inicio,fim) in enumerate(zip(marcos,marcos[1:]),1):
        nome='E'+str(i)
        lim={a:calibrar(ds[a],inicio) for a in ATIVOS}
        for a,(e,v) in lim.items():
            calib.append(dict(bloco=nome,ativo=a,inicio_treino=(inicio-2160*H).date(),fim_exclusivo=inicio.date(),excursao=e,volume=v))
        for mult in (1,2):
            row,ops=simular(ds,inicio,fim,nome,mult,lim)
            resumo.append(row); trades.extend(ops)
            print('%s %9s %3d operações   %+8.4f%%  DD %+.3f%%'%(nome,row['cenario'],row['operacoes'],row['retorno_pct'],row['dd_pct']))
    salvar('blocos_extra.csv',resumo)
    salvar('operacoes_extra.csv',trades)
    salvar('limiares_extra.csv',calib)
    for scenario in ['base','estresse']:
        rl=[r for r in resumo if r['cenario']==scenario]
        print(scenario,'%.5f%%'%((math.prod(1+r['retorno_pct']/100 for r in rl)-1)*100),sum(r['operacoes'] for r in rl),'operações')
if __name__=='__main__':
    run()
