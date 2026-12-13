# App da Família — iPhone

Esse app abre o site da família (https://familia-app-mznd.onrender.com) dentro de um app nativo
e, depois que você faz login uma vez, continua mandando sua localização pro servidor de vez em
quando (a cada ~15 min ou se você andar uns 150m) mesmo com o app fechado — é o que o site puro
não consegue fazer no iPhone.

O app é compilado automaticamente pelo GitHub (um Mac na nuvem, sem precisar de Mac próprio) toda
vez que algo muda nessa pasta, e enviado pro TestFlight da Apple.

## O que falta fazer (só uma vez), no seu Apple ID

Se você já tem uma conta no **Apple Developer Program** (paga, US$ 99/ano) — a mesma que foi usada
pro app do motoboy — os passos são:

1. **Registrar o app novo** no [developer.apple.com](https://developer.apple.com) → Certificates,
   IDs & Profiles → Identifiers → "+" → App IDs → Bundle ID `br.com.copas.familia`.
2. **Criar o app no App Store Connect** ([appstoreconnect.apple.com](https://appstoreconnect.apple.com))
   → My Apps → "+" → New App → plataforma iOS, nome "Família", bundle `br.com.copas.familia`.
3. **Criar um grupo de teste no TestFlight** desse app chamado exatamente **Família**, e adicionar
   o e-mail de cada pessoa da família que vai instalar (eles recebem um convite por e-mail).
4. **Segredos no GitHub** (repositório `familia-app` → Settings → Secrets and variables → Actions
   → New repository secret). Se você já tem esses valores salvos de quando configurou o app do
   motoboy, são os mesmos (a chave da API vale pra conta toda, não por app):
   - `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8` — da chave da API do App Store Connect
     (Users and Access → Integrations → App Store Connect API → gerar uma chave com acesso "Admin"
     ou "App Manager", se ainda não tiver uma).
   - `APPLE_TEAM_ID` — o ID do seu time (canto da página developer.apple.com, ou em Membership).
   - `MATCH_PASSWORD` — uma senha qualquer que você escolhe, só serve pra cifrar o certificado
     guardado no ramo `certificados-ios` deste repositório (pode ser a mesma do projeto do motoboy
     ou uma nova — não precisa ser igual).

Se você **não tem** conta no Apple Developer Program, esse é o único passo realmente obrigatório
(e pago) — sem ela não dá pra colocar nada no TestFlight nem na App Store, nem compilado aqui nem
num Mac próprio.

## Depois de configurado

- Todo `git push` que mexa em `ios-familia/` dispara o build sozinho (aba **Actions** no GitHub).
- Ou, a qualquer momento, rode manualmente: aba **Actions** → "App da família (iPhone)" →
  **Run workflow**.
- O build leva uns 15-20 min. Quando terminar, a Apple processa (mais uns minutos) e manda um
  convite por e-mail pra cada pessoa do grupo **Família** — aí é só abrir o convite no iPhone,
  instalar o app **TestFlight** e depois o app **Família** por dentro dele.
- Builds do TestFlight expiram em 90 dias — o workflow já está agendado pra rodar sozinho a cada
  2 meses e mandar uma versão nova, então ninguém fica sem o app.

## Permissão de localização

Na primeira vez que a pessoa faz login no app, ele vai pedir permissão de localização. É
importante escolher **"Permitir Sempre"** (não só "Ao Usar o App") — só assim ele consegue
atualizar a localização com o app fechado. Se a pessoa escolher "Ao Usar", o app funciona igual
ao site (só atualiza quando está aberto).

## Onde mexer

- Endereço do site: `SERVIDOR` em `Familia/App.swift`.
- Intervalo de atualização em segundo plano (hoje 15 min / 150m): `ultimoEnvio` e
  `lm.distanceFilter` em `Familia/App.swift`.
- Nome/ícone do app: `Familia/Info.plist` e `Familia/Assets.xcassets/AppIcon.appiconset`.
