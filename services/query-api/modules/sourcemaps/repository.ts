// Source maps as uploaded, one row per release and script.
import { chTime, type Db } from '../../lib/clickhouse.ts'
import { BaseRepository, DB } from '../../lib/core.ts'
import { Repository } from '../../../shared/di.ts'

@Repository(DB)
export class SourceMapRepository extends BaseRepository {
  constructor(db: Db) {
    super(db, { max_execution_time: 20, output_format_json_quote_64bit_integers: 0 })
  }

  save(project: string, release: string, file: string, map: string, deleted = false) {
    return this.insert('source_maps', [{ project_id: project, release, file, map, bytes: Buffer.byteLength(map), uploaded_at: chTime(Date.now()), deleted }])
  }

  list(project: string) {
    return this.rows<{ release: string; file: string; bytes: number; uploaded_at: string }>(
      `SELECT release, file, bytes, formatDateTime(uploaded_at, '%FT%T.%fZ', 'UTC') AS uploaded_at FROM source_maps FINAL
       WHERE project_id = {project:String} AND NOT deleted ORDER BY uploaded_at DESC LIMIT 2000`,
      { project },
    )
  }

  maps(project: string, release: string, files: string[]) {
    return this.rows<{ file: string; map: string }>(
      `SELECT file, map FROM source_maps FINAL WHERE project_id = {project:String} AND release = {release:String} AND file IN {files:Array(String)} AND NOT deleted`,
      { project, release, files },
    )
  }
}
