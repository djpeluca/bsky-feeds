import { MongoClient, ReadConcern, type Db, type MongoClientOptions, type Document } from 'mongodb'
import type { AppConfig } from '../config.js'
import { logger } from '../logger.js'
import { ForbiddenOperationError } from '../util/errors.js'

let client: MongoClient | undefined

const ALLOWED_COMMANDS = new Set(['listCollections', 'listIndexes', 'collStats', 'ping', 'explain'])

export async function getMongoClient(config: AppConfig): Promise<MongoClient> {
  if (client) return client
  const options: MongoClientOptions = {
    retryReads: true,
    readPreference: config.readPreference,
    readConcern: new ReadConcern(config.readConcern),
    monitorCommands: false,
  }
  client = new MongoClient(config.mongoUri, options)
  await client.connect()
  logger.info({ db: config.mongoDb, readPreference: config.readPreference }, 'Connected to MongoDB')
  return client
}

export async function getDb(config: AppConfig): Promise<Db> {
  const mongo = await getMongoClient(config)
  return mongo.db(config.mongoDb)
}

export async function runReadCommand(db: Db, command: Document) {
  const commandNames = Object.keys(command)
  if (commandNames.length === 0) {
    throw new ForbiddenOperationError('Command payload cannot be empty')
  }
  const commandName = commandNames[0]
  if (!ALLOWED_COMMANDS.has(commandName)) {
    throw new ForbiddenOperationError(`Command ${commandName} is not permitted on read-only server`)
  }
  return db.command(command)
}

export async function closeMongoClient(): Promise<void> {
  if (!client) return
  await client.close()
  client = undefined
}
