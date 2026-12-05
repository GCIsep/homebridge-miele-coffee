# homebridge-miele-coffee

Plugin Homebridge para a máquina de café **Miele CM6360** (série CM6, com Wi‑Fi/Miele@home).
Objetivo principal: **tirar um cappuccino (ou outra bebida) a uma hora marcada, só se o MobileStart estiver ativo na máquina**, controlado a partir do HomeKit.

Idioma: comentários de código e README em português de Portugal; identificadores em inglês.

---

## O que o plugin deve fazer

1. Ligar à **Miele 3rd Party API** (cloud, REST + Server-Sent Events) com OAuth2.
2. Descobrir as máquinas de café da conta (tipo de aparelho `17` = Coffee System; confirmar no `GET /devices`).
3. Expor no HomeKit, por máquina:
   - **Sensor "MobileStart ativo"** (ContactSensor ou OccupancySensor): reflete `state.remoteEnable.mobileStart`.
   - **Interruptor momentâneo por bebida** configurada (ex.: "Cappuccino"): ao ligar, inicia a bebida e volta a desligar sozinho após ~1 s.
   - (Opcional) **Interruptor ligar/desligar** a máquina, se a ação `powerOn`/`powerOff` estiver disponível em `GET /devices/{id}/actions`.
   - (Opcional) Sensor de estado/programa em curso, se for útil.
4. **Agendamento:** a forma preferida é o utilizador criar uma automação HomeKit ("Às 7:30 → ligar interruptor Cappuccino"). Como alternativa, suportar um agendamento interno na config (`schedules: [{ time: "07:30", days: [1-5], beverage: "cappuccino" }]`) com `node-cron` ou semelhante, usando o fuso horário do sistema.
5. Antes de iniciar qualquer bebida, **verificar sempre o estado atual do MobileStart** (pedido fresco à API, não só cache). Se estiver desligado: não fazer nada, registar no log e repor o interruptor a off.

## Regras de segurança (obrigatórias)

- **Nunca** tentar ativar o MobileStart remotamente: é um requisito de segurança da Miele e só pode ser ligado na própria máquina. O plugin apenas o lê.
- Não repetir pedidos de início automaticamente em caso de erro (risco de duas bebidas / derrame). Um erro → log + interruptor volta a off.
- Se a máquina estiver a ser usada manualmente, a API recusa; tratar esse erro de forma clara no log.
- No README, avisar: o MobileStart desliga‑se ao fim de ~24 h (confirmar no manual da CM6360); a chávena tem de ficar no sítio; o leite **não é refrigerado** na máquina — recomendar o termo inox MB‑CM pré‑arrefecido e evitar muitas horas de espera para bebidas com leite.

## Miele 3rd Party API — notas

Documentação oficial: https://developer.miele.com (ler antes de implementar; os URLs e formatos abaixo devem ser **confirmados** lá, podem ter mudado).

- Base: `https://api.mcs3.miele.com/v1`
- OAuth2 Authorization Code com client ID/secret da conta Miele Developer. Confirmar os endpoints de `authorize` e `token` atuais na documentação. Implementar refresh automático do token.
- Endpoints relevantes:
  - `GET /devices` — lista aparelhos e estado (inclui `state.remoteEnable.mobileStart`, `state.status`, `state.ProgramID`).
  - `GET /devices/{deviceId}/actions` — ações disponíveis no momento (ex.: `powerOn`, `powerOff`).
  - `PUT /devices/{deviceId}/actions` — executar ação.
  - `GET /devices/{deviceId}/programs` — programas/bebidas que a máquina aceita (só com MobileStart/MobileControl). **Usar isto para obter o `programId` do cappuccino; não inventar IDs.**
  - `PUT /devices/{deviceId}/programs` — iniciar programa, corpo `{ "programId": <id> }` (confirmar se as máquinas de café aceitam parâmetros extra, ex. tamanho/intensidade).
  - `GET /devices/all/events` (SSE) — atualizações em tempo real; usar em vez de polling, com reconexão automática e backoff.
- Respeitar limites de pedidos; se o SSE cair, fazer polling lento (ex.: 60 s) como fallback.
- Cabeçalho `Accept-Language: pt` ou `en` para os textos localizados.

## Stack e estrutura

- TypeScript, Node.js LTS, a partir do template oficial `homebridge/homebridge-plugin-template`.
- **Dynamic Platform Plugin** (`platform: "MieleCoffee"`), acessórios em cache via `api.registerPlatformAccessories`.
- HTTP com `fetch` nativo do Node (sem axios, a não ser que seja preciso); SSE com `eventsource` ou implementação própria.
- `config.schema.json` para a Homebridge Config UI X, com:
  - `clientId`, `clientSecret`, `language`
  - `beverages`: lista `{ name, programId }` (com um botão/ajuda para descobrir os IDs)
  - `schedules` (opcional)
  - `exposePowerSwitch` (bool)
- **Custom UI** (`homebridge-ui/`) para o fluxo OAuth (abrir login Miele, colar/receber o código, guardar tokens). Tokens guardados em `api.user.storagePath()`/`miele-coffee-tokens.json`, nunca no `config.json` nem no log.

Estrutura sugerida:

```
src/
  index.ts            # registo da plataforma
  platform.ts         # descoberta de aparelhos, ciclo de vida
  mieleClient.ts      # OAuth, REST, SSE, refresh de token
  coffeeAccessory.ts  # serviços HomeKit (sensor MobileStart, interruptores)
  scheduler.ts        # agendamentos internos (opcional)
  types.ts
homebridge-ui/        # custom UI para OAuth
config.schema.json
test/                 # testes com a API simulada
```

## Comandos

```bash
npm install
npm run build        # tsc
npm run lint
npm test             # vitest/jest com mock da API Miele
npm run watch        # homebridge -D em modo dev com nodemon (ver template)
```

## Testes

- Mock completo da API (nock ou msw): `GET /devices` com MobileStart true/false, `PUT /programs` com sucesso e com erro (máquina em uso manual, token expirado).
- Testar: bebida **não** é iniciada com MobileStart desligado; interruptor volta a off em todos os casos; refresh do token; reconexão SSE.
- Não fazer pedidos reais à API nos testes automáticos.

## Fora de âmbito

- A máquina antiga **CM6300** não tem Wi‑Fi: não é suportada.
- Não usar protocolos locais não oficiais da Miele; só a API cloud oficial.

## Antes de publicar

- README em PT (e EN) com: criar conta em developer.miele.com, obter client ID/secret, ligar Miele@home, ativar MobileStart na máquina, exemplos de automação HomeKit, avisos de segurança acima.
- Seguir os requisitos de "Verified by Homebridge".
