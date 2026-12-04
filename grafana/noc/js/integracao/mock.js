/**
 * @fileoverview Gerador de snapshot simulado para demonstração do NOC 3D.
 * Só é usado quando pedido explicitamente (`?mock=1`); nunca como substituto
 * silencioso do Zabbix (ADR-012). Produz o mesmo formato de `obterSnapshot()`,
 * com os problemas que o Zabbix abriria pelos limiares padrão do firmware.
 */

// Limiares padrão do firmware (os mesmos padrões das macros do Zabbix). Só
// servem para a demonstração parecer coerente; o painel real não os usa.
const DEMO_TEMP_ALERTA = 28;
const DEMO_TEMP_CRITICO = 32;
const DEMO_UMID_ALERTA = 65;

const CICLOS_ENTRE_ABERTURA_PORTA = 6;

function oscilar(atual, passo, min, max, direcao) {
  let proximo = atual + passo * direcao;
  if (proximo >= max) return { valor: max, direcao: -1 };
  if (proximo <= min) return { valor: min, direcao: 1 };
  return { valor: Number(proximo.toFixed(1)), direcao };
}

/** Cria um gerador com estado entre ciclos. */
export function criarGeradorMock() {
  let passo = 0;
  let temp = 24;
  let dirTemp = 1;
  let umid = 50;
  let dirUmid = 1;

  /** @returns {import('./zabbix.js').Snapshot} */
  function proximoCiclo() {
    passo += 1;
    const agora = Math.floor(Date.now() / 1000);
    ({ valor: temp, direcao: dirTemp } = oscilar(temp, 1.2, 20, 34, dirTemp));
    ({ valor: umid, direcao: dirUmid } = oscilar(umid, 3, 35, 72, dirUmid));
    const resto = passo % CICLOS_ENTRE_ABERTURA_PORTA;
    const porta = resto === 0 || resto === 1 ? 1 : 0;

    const problemas = [];
    if (temp > DEMO_TEMP_CRITICO) {
      problemas.push({ nome: 'Temperatura crítica (simulado)', severidade: 4, servico: 'climatizacao', chaves: ['esp32.temp'] });
    } else if (temp > DEMO_TEMP_ALERTA) {
      problemas.push({ nome: 'Temperatura em alerta (simulado)', severidade: 2, servico: 'climatizacao', chaves: ['esp32.temp'] });
    }
    if (umid > DEMO_UMID_ALERTA) {
      problemas.push({ nome: 'Umidade em alerta (simulado)', severidade: 2, servico: 'climatizacao', chaves: ['esp32.umid'] });
    }

    const item = (valor) => ({ valor: String(valor), clock: agora });
    return {
      itens: {
        'esp32.temp': item(temp),
        'esp32.umid': item(umid),
        'esp32.sensor_dht_ok': item(1),
        'esp32.porta': item(porta),
        'esp32.estado': item(porta ? 'PORTA ABERTA' : 'NORMAL'),
        'esp32.modo': item('ARMADO'),
        'esp32.lwt': item('online'),
        'esp32.heartbeat': item(passo * 30),
      },
      problemas,
    };
  }

  return { proximoCiclo };
}
