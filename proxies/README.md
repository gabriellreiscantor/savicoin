# Bybit Proxy — contrato compartilhado

O `bybit-client.ts` das edge functions roteia **todo** o egress à Bybit por
`BYBIT_PROXY_URL` quando essa env var está setada. Sem ela, chama Bybit
direto (comportamento antigo).

## Contrato

Requisição do client → proxy:

```
<METHOD> ${BYBIT_PROXY_URL}<path-com-querystring>
Headers:
  X-Bybit-Env: testnet | mainnet     # define o host destino
  X-Proxy-Auth: <BYBIT_PROXY_AUTH>   # shared secret
  X-BAPI-* + Content-Type            # repassados como vieram (assinatura Bybit)
Body: exatamente como o client enviou (JSON string em POST, vazio em GET)
```

Resposta proxy → client:

- status HTTP idêntico ao devolvido pela Bybit
- corpo cru idêntico (o `safeJson` do client cuida do parse defensivo)
- ct opcional

Hosts destino (o proxy resolve pelo header `X-Bybit-Env`):

- `testnet` → `https://api-testnet.bybit.com`
- `mainnet` → `https://api.bybit.com`

## Secrets a configurar no projeto (Cloud → Settings → Secrets)

- `BYBIT_PROXY_URL` — URL do proxy (sem barra final). Ex.:
  `https://savi-bybit.workers.dev` ou `https://bybit-proxy.meudominio.tld`
- `BYBIT_PROXY_AUTH` — string aleatória forte (o mesmo valor vai no proxy)

## Implementações prontas

- `worker.js` — Cloudflare Worker (etapa 1).
- `vps/` — Docker Compose + Caddy (etapa 2, fallback caso o Worker também caia em 403 por região).
