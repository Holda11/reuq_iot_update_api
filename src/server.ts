import Fastify from 'fastify'
import rateLimit from '@fastify/rate-limit'
import { connect, IClientOptions, MqttClient } from 'mqtt'

const fastify = Fastify({ logger: true })

// ---- config (env/secret klidně přes dotenv) ----
const MQTT_URL = process.env.MQTT_URL ?? 'mqtt://localhost:1883'
const API_KEY  = process.env.API_KEY  ?? 'dev-key'

// ---- jednoduché API key auth ----
fastify.addHook('onRequest', async (req, reply) => {
  const key = req.headers['x-api-key']
  if (key !== API_KEY) {
    return reply.code(401).send({ error: 'Unauthorized' })
  }
})

// ---- rate limit ----
await fastify.register(rateLimit, { max: 60, timeWindow: '1 minute' })

// ---- MQTT client ----
const mqttOpts: IClientOptions = { reconnectPeriod: 1000 }
const mqtt: MqttClient = connect(MQTT_URL, mqttOpts)

mqtt.on('connect', () => fastify.log.info('MQTT connected'))
mqtt.on('error', (err) => fastify.log.error({ err }, 'MQTT error'))

// Pomůcka pro publikování s QoS 1 a retained volitelně
const publishJSON = (topic: string, payload: any, retained = false) =>
  new Promise<void>((resolve, reject) => {
    mqtt.publish(topic, JSON.stringify(payload), { qos: 1, retain: retained }, (err) =>
      err ? reject(err) : resolve()
    )
  })

// ---- route: pošli update na konkrétní device ----
fastify.route<{
  Params: { deviceId: string }
  Body: {
    version: string
    url: string          // kde stáhnout FW/binárku
    signature?: string   // volitelné podepsání (HMAC/Ed25519)
    force?: boolean
  }
}>({
  method: 'POST',
  url: '/devices/:deviceId/update',
  schema: {
    params: { type: 'object', properties: { deviceId: { type: 'string' } }, required: ['deviceId'] },
    body: {
      type: 'object',
      properties: {
        version: { type: 'string' },
        url: { type: 'string', format: 'uri' },
        signature: { type: 'string' },
        force: { type: 'boolean' },
      },
      required: ['version', 'url']
    }
  },
  handler: async (req, reply) => {
    const { deviceId } = req.params
    const { version, url, signature, force } = req.body

    const topic = `devices/${deviceId}/update`
    await publishJSON(topic, {
      type: 'firmware.update',
      at: new Date().toISOString(),
      version, url, signature, force: !!force
    }, false)

    return reply.send({ ok: true, deviceId, topic })
  }
})

// ---- healthcheck ----
fastify.get('/health', async () => ({ ok: true }))

// ---- start ----
fastify.listen({ port: 3000, host: '0.0.0.0' })
  .catch((err) => { fastify.log.error(err); process.exit(1) })