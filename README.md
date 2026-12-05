# homebridge-miele-coffee

Plugin [Homebridge](https://homebridge.io) para máquinas de café **Miele** com Wi‑Fi (testado para a **CM6360**), através da API oficial **Miele 3rd Party API**.

*[English below](#english)*

## O que faz

Por cada máquina de café na sua conta Miele, o HomeKit passa a ter:

- **Sensor "MobileStart"** (sensor de contacto): *fechado/detetado* = MobileStart ativo na máquina.
- **Um interruptor por bebida** configurada (ex.: "Cappuccino"): ao ligar, a bebida começa e o interruptor volta a desligar ao fim de ~1 s.
- **(Opcional) Interruptor ligar/desligar** a máquina.

Antes de cada bebida o plugin pede à Miele o estado **atual** da máquina e **só avança se o MobileStart estiver ativo**. Se não estiver, nada acontece e fica registado no log.

## Avisos de segurança — leia antes de usar

- **O MobileStart só pode ser ativado na própria máquina.** É um requisito de segurança da Miele; o plugin nunca o tenta ativar, apenas o lê.
- **O MobileStart desliga‑se sozinho** passado algum tempo (cerca de 24 h; confirme no manual da sua CM6360). Ative‑o na noite anterior, não com dias de antecedência.
- **A chávena tem de estar no sítio** quando a bebida começa. O plugin não sabe se há chávena.
- **O leite não é refrigerado na máquina.** Para bebidas com leite use o recipiente inox **MB‑CM** pré‑arrefecido e evite muitas horas de espera entre deixar o leite e a hora da bebida.
- Se um pedido falhar, o plugin **não repete** (para não sair uma segunda bebida). Depois de um pedido, novos pedidos à mesma máquina são ignorados durante 60 s.
- Se a máquina estiver a ser usada à mão, a Miele recusa o pedido; isso aparece no log.

## Instalação

1. **Conta de programador Miele.** Em [developer.miele.com](https://developer.miele.com), registe‑se e peça credenciais: recebe um **Client ID** e um **Client Secret**. O e‑mail pode ser diferente do da app Miele.
2. **App Miele.** A máquina tem de estar ligada ao Wi‑Fi e adicionada à sua conta na app Miele (antiga Miele@home).
3. **Instale o plugin** pela Homebridge Config UI X (procure *Miele Coffee*) ou com `npm install -g homebridge-miele-coffee`.
4. **Configure** nas definições do plugin:
   - preencha **Client ID** e **Client Secret**;
   - *Servidor de login*: **Novo** (Portugal e resto da UE) ou **Antigo** (outros países);
   - clique em **Login Miele**, entre com a conta da **app Miele** e autorize a máquina de café;
   - no fim, o browser vai para `http://localhost/miele-coffee-callback?code=…`, que **não abre**: copie o URL inteiro da barra de endereço, cole‑o no plugin e clique **Guardar autorização**.
5. **Bebidas:** ative o **MobileStart** na máquina, clique em **Descobrir → Ver bebidas** e em **Adicionar** nas bebidas que quer no HomeKit. Clique **Guardar** e reinicie a Homebridge.

Os tokens ficam em `<pasta da Homebridge>/miele-coffee-tokens.json` e nunca no `config.json`.

> Se ao registar a aplicação a Miele pediu um *Redirect URI*, ponha exatamente o mesmo valor no campo **Redirect URI** do plugin.

## Agendar o café

### Com uma automação HomeKit (recomendado)

Na app Casa: **Automação → Hora do dia → 7:30, dias úteis → ligar "Cappuccino"**.

Opcionalmente, use o sensor **MobileStart** para ser avisado: crie uma notificação, ou uma automação "quando o MobileStart desligar" para se lembrar de o voltar a ativar.

### Com agendamento interno (alternativa)

Na configuração, em **Agendamentos internos**:

```json
"schedules": [
  { "time": "07:30", "days": [1, 2, 3, 4, 5], "beverage": "Cappuccino" }
]
```

Usa a hora local do sistema onde corre a Homebridge. Dias: 0 = domingo … 6 = sábado.

## Exemplo de configuração

```json
{
  "platform": "MieleCoffee",
  "name": "Miele Coffee",
  "clientId": "…",
  "clientSecret": "…",
  "authProvider": "new",
  "language": "pt",
  "beverages": [
    { "name": "Cappuccino", "programId": 0 }
  ],
  "exposePowerSwitch": false
}
```

O `programId` tem de vir de **Descobrir bebidas** (a Miele não publica a lista; não invente valores).

## Desenvolvimento

```bash
npm install
npm run build
npm run lint
npm test      # API Miele simulada; sem pedidos reais
npm run watch # Homebridge local em ./.homebridge-dev
```

---

## English

Homebridge plugin for Wi‑Fi **Miele coffee machines** (built for the **CM6360**) using the official **Miele 3rd Party API**.

**Exposes**, per machine: a **MobileStart** contact sensor (detected = MobileStart on); a **momentary switch per configured beverage** that starts the drink and turns itself off after ~1 s; and an optional **power switch**.

Before every drink the plugin fetches the machine's **current** state and only proceeds if **MobileStart is enabled**. Otherwise nothing happens and the reason is logged.

**Safety notes**
- MobileStart can only be enabled **on the machine itself**; the plugin only reads it.
- MobileStart switches itself off after a while (around 24 h; check your CM6360 manual).
- A cup must be in place. Milk is **not refrigerated** in the machine: use the pre‑chilled stainless **MB‑CM** milk container and avoid long waits for milk drinks.
- Failed start requests are **never retried**, and further requests to the same machine are ignored for 60 s after a start.

**Setup**
1. Register at [developer.miele.com](https://developer.miele.com) to get a Client ID and Client Secret.
2. Make sure the machine is connected and added to your account in the Miele app.
3. In the plugin settings, enter the credentials, pick the login server (**New** for the EU, **Legacy** elsewhere), click **Login Miele**, sign in with your Miele app account, then paste the full `http://localhost/…?code=…` URL your browser ends up on (the page will not load; that's expected).
4. Turn on MobileStart on the machine, click **Discover → Show beverages**, add the drinks you want, save, and restart Homebridge.

**Scheduling:** create a Home app automation (e.g. "7:30 on weekdays → turn on *Cappuccino*"), or use the optional internal `schedules` setting (system local time, days 0 = Sunday … 6 = Saturday).

## Licença / License

Apache-2.0
