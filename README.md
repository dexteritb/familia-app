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
| `TURSO_DATABASE_URL` | URL do banco no Turso (ex: `libsql://seu-banco.turso.io`) | sem ela, usa um arquivo SQLite local **descartável** |
| `TURSO_AUTH_TOKEN` | token de autenticação do Turso | — |
| `CLOUDINARY_CLOUD_NAME` | nome da conta Cloudinary | sem ela, upload de foto falha |
| `CLOUDINARY_API_KEY` | API key do Cloudinary | — |
| `CLOUDINARY_API_SECRET` | API secret do Cloudinary | — |

## Banco de dados e fotos (persistentes)

O app guarda os dados fora do próprio servidor, então eles sobrevivem a redeploys e reinícios — mesmo num host gratuito que "zera o disco" a cada deploy (como o plano grátis do Render):

- **Banco**: [Turso](https://turso.tech) (SQLite na nuvem, plano grátis generoso, sem cartão). Crie um banco no dashboard/CLI do Turso e pegue a URL (`libsql://...`) e um token — viram `TURSO_DATABASE_URL` e `TURSO_AUTH_TOKEN`.
- **Fotos**: [Cloudinary](https://cloudinary.com) (plano grátis). No painel, a aba "Dashboard" já mostra Cloud name, API Key e API Secret — viram `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`.

Sem essas variáveis o app ainda roda (bom pra testar na sua máquina), mas usa um arquivo SQLite local e não aceita upload de fotos — nada disso sobrevive a um redeploy em produção.

## Publicando (ecodados / seu servidor)

É uma aplicação Node.js comum (sem SQLite local em produção — o banco mora no Turso), então roda em qualquer VPS, Docker, Render, Railway etc. igual aos outros projetos que você já mantém.

1. Suba a pasta inteira para o servidor.
2. `npm install --production`
3. Defina `FAMILY_CODE`, `SESSION_SECRET`, `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` e `CLOUDINARY_API_SECRET` como variáveis de ambiente.
4. **Use HTTPS** (direto ou atrás de um proxy/Nginx) — sem HTTPS o navegador não libera o GPS do celular para o site.
5. Rode com um gerenciador de processo (`pm2 start server.js --name familia-app`, ou um serviço systemd) para reiniciar sozinho se cair.

Depois, cada pessoa da família abre o link do servidor no celular, cria a conta com o código combinado, e pronto.

## Sobre a localização

Não existe app que "puxe" o GPS do celular de alguém sem a pessoa abrir o app e permitir — isso é uma restrição do próprio navegador/sistema, não deste código. Por isso o modelo aqui é **check-in**: a pessoa toca em "Atualizar meu local" quando quiser, o navegador pede permissão de localização na primeira vez, e a partir daí fica rápido (um toque). Isso já cobre o uso típico de família ("cheguei em casa", "saí da Saborey", "estou a caminho").

Se no futuro vocês quiserem rastreamento contínuo automático (sem precisar tocar em nada), dá para evoluir para um app de celular nativo (Android/iOS) ou um PWA instalado com permissão de localização em segundo plano — isso já é um projeto maior, bem além de um site comum.
