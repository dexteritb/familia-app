# App da Família

App web (Node.js) com:
- **Localização por check-in**: cada pessoa atualiza seu local (usa o GPS do celular, com permissão do navegador, ou texto manual tipo "Em casa"/"Saborey"). Todos veem num mapa (OpenStreetMap) e numa lista, em tempo real (Socket.io).
- **Agenda**: eventos compartilhados (toda a família vê) ou individuais (só quem criou vê).
- **Chat**: um grupo único em tempo real.
- **Fotos**: mural onde qualquer um posta foto + legenda.

Login simples por usuário/senha. Para criar conta é preciso o **código da família** (evita que estranhos se cadastrem).

## Rodando localmente

```bash
npm install
FAMILY_CODE=escolha-um-codigo SESSION_SECRET=troque-isto node server.js
```

Abra `http://localhost:3000` no celular de cada pessoa da família (na mesma rede, ou já publicado — ver abaixo).

## Variáveis de ambiente

| Variável | Para quê | Padrão |
|---|---|---|
| `PORT` | porta do servidor | `3000` |
| `FAMILY_CODE` | código pedido no cadastro | `familia123` |
| `SESSION_SECRET` | chave de assinatura do cookie de sessão | precisa trocar em produção |
| `DATA_DIR` | onde fica o banco SQLite e as fotos | `./data` |

## Publicando (ecodados / seu servidor)

É uma aplicação Node.js comum, sem dependências externas de banco (usa SQLite em arquivo via `better-sqlite3`), então roda em qualquer VPS, Docker, Render, Railway etc. igual aos outros projetos que você já mantém.

1. Suba a pasta inteira para o servidor.
2. `npm install --production`
3. Defina `FAMILY_CODE` e `SESSION_SECRET` como variáveis de ambiente (não deixe os valores padrão).
4. **Use HTTPS** (direto ou atrás de um proxy/Nginx) — sem HTTPS o navegador não libera o GPS do celular para o site.
5. Rode com um gerenciador de processo (`pm2 start server.js --name familia-app`, ou um serviço systemd) para reiniciar sozinho se cair.
6. Garanta que `data/` (banco + fotos enviadas) fique num volume persistente — se for Docker, monte `data/` como volume; senão as fotos somem a cada deploy.

Depois, cada pessoa da família abre o link do servidor no celular, cria a conta com o código combinado, e pronto.

## Sobre a localização

Não existe app que "puxe" o GPS do celular de alguém sem a pessoa abrir o app e permitir — isso é uma restrição do próprio navegador/sistema, não deste código. Por isso o modelo aqui é **check-in**: a pessoa toca em "Atualizar meu local" quando quiser, o navegador pede permissão de localização na primeira vez, e a partir daí fica rápido (um toque). Isso já cobre o uso típico de família ("cheguei em casa", "saí da Saborey", "estou a caminho").

Se no futuro vocês quiserem rastreamento contínuo automático (sem precisar tocar em nada), dá para evoluir para um app de celular nativo (Android/iOS) ou um PWA instalado com permissão de localização em segundo plano — isso já é um projeto maior, bem além de um site comum.
