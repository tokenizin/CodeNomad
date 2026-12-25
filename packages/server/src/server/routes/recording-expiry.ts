import fs from "fs"
import path from "path"
import { deleteServerRecordingsBefore } from "../../lib/tokidapp-queries"
import type { Logger } from "../../logger"
import { RECORDINGS_DIR, deleteLocalRecordingsBefore } from "./local-recordings"

const DAY_MS = 24 * 60 * 60 * 1000
/** Also stated in the web app: "voiceRecordings.expiry" in each language. */
const KEEP_DAYS = 30

/**
 * Delete voice recordings that are too old. Audio goes by the file's own date, so files that no recording
 * names go too. Each part is independent: what fails, such as the database being down, is made up for next time.
 */
export async function deleteOldRecordings(logger: Logger, now = Date.now()): Promise<void> {
  const cutoff = new Date(now - KEEP_DAYS * DAY_MS)
  let files = 0
  for (const name of fs.existsSync(RECORDINGS_DIR) ? fs.readdirSync(RECORDINGS_DIR) : []) {
    if (!name.endsWith(".webm")) continue
    try {
      const file = path.join(RECORDINGS_DIR, name)
      if (fs.statSync(file).mtime >= cutoff) continue
      fs.rmSync(file)
      files++
    } catch (error) {
      logger.warn({ err: error, name }, "Could not delete an old voice recording")
    }
  }
  if (files > 0) logger.info({ files, days: KEEP_DAYS }, "Deleted old voice recordings")

  try {
    deleteLocalRecordingsBefore(cutoff)
  } catch (error) {
    logger.warn({ err: error }, "Could not remove old voice recordings from the local list")
  }
  try {
    await deleteServerRecordingsBefore(cutoff)
  } catch (error) {
    logger.warn({ err: error }, "Could not remove old voice recordings from the database")
  }
}

/** Now and once a day from now on. */
export function startRecordingExpiry(logger: Logger): void {
  const run = () => void deleteOldRecordings(logger).catch((error) => logger.warn({ err: error }, "Deleting old voice recordings failed"))
  run()
  setInterval(run, DAY_MS).unref()
}
