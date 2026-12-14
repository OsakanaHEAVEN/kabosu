package jp.kabosu.learn

import android.content.Context
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.Upsert
import androidx.room.withTransaction
import jp.kabosu.engine.Carry
import jp.kabosu.engine.Daily
import jp.kabosu.engine.Progress
import jp.kabosu.engine.Snapshot
import jp.kabosu.engine.kabosuJson
import kotlinx.serialization.Serializable

@Entity(tableName = "sense_progress")
data class SenseRow(@PrimaryKey val senseId: String, val payload: String)

@Entity(tableName = "daily_progress")
data class DailyRow(@PrimaryKey val date: String, val payload: String)

@Entity(tableName = "study_metadata")
data class MetadataRow(@PrimaryKey val id: Int = 1, val payload: String)

@Entity(tableName = "study_writes")
data class SessionWrite(@PrimaryKey val sessionId: String, val sequence: Int)

@Dao interface ProgressDao {
    @Query("SELECT * FROM sense_progress") suspend fun senses(): List<SenseRow>
    @Query("SELECT * FROM daily_progress") suspend fun days(): List<DailyRow>
    @Query("SELECT * FROM study_metadata WHERE id = 1") suspend fun metadata(): MetadataRow?
    @Query("SELECT * FROM study_writes WHERE sessionId = :id") suspend fun write(id: String): SessionWrite?
    @Upsert suspend fun upsertSenses(rows: List<SenseRow>)
    @Upsert suspend fun upsertDays(rows: List<DailyRow>)
    @Upsert suspend fun upsertMetadata(row: MetadataRow)
    @Upsert suspend fun upsertWrite(write: SessionWrite)
    @Query("DELETE FROM sense_progress") suspend fun clearSenses()
    @Query("DELETE FROM daily_progress") suspend fun clearDays()
    @Query("DELETE FROM study_metadata") suspend fun clearMetadata()
    @Query("DELETE FROM study_writes") suspend fun clearWrites()
}

@Database(entities = [SenseRow::class, DailyRow::class, MetadataRow::class, SessionWrite::class], version = 1)
abstract class ProgressDatabase : RoomDatabase() {
    abstract fun progressDao(): ProgressDao
    companion object {
        fun open(context: Context, name: String = "kabosu.db"): ProgressDatabase =
            Room.databaseBuilder(context.applicationContext, ProgressDatabase::class.java, name).build()
    }
}

@Serializable private data class Metadata(val unlocked: Set<Int> = setOf(1), val carry: List<Carry> = emptyList())

class ProgressRepository(private val database: ProgressDatabase) {
    private val dao = database.progressDao()

    suspend fun read(): Snapshot = database.withTransaction { load() }

    suspend fun update(change: (Snapshot) -> Snapshot): Snapshot = database.withTransaction {
        val before = load()
        change(before).also { save(before, it) }
    }

    suspend fun <T> record(sessionId: String, sequence: Int, change: (Snapshot) -> Pair<Snapshot, T>): Pair<Snapshot, T>? =
        database.withTransaction {
            require(sequence >= 0)
            val previous = dao.write(sessionId)?.sequence
            if (previous != null && previous >= sequence) return@withTransaction null
            require(sequence == (previous ?: -1) + 1)
            val before = load()
            val (after, result) = change(before)
            save(before, after)
            dao.upsertWrite(SessionWrite(sessionId, sequence))
            after to result
        }

    suspend fun replace(snapshot: Snapshot) = database.withTransaction {
        dao.clearSenses()
        dao.clearDays()
        dao.clearMetadata()
        dao.clearWrites()
        save(Snapshot(), snapshot)
    }

    private suspend fun load(): Snapshot {
        val meta = dao.metadata()?.let { kabosuJson.decodeFromString<Metadata>(it.payload) } ?: Metadata()
        return Snapshot(
            dao.senses().associate { it.senseId to kabosuJson.decodeFromString<Progress>(it.payload) },
            dao.days().associate { it.date to kabosuJson.decodeFromString<Daily>(it.payload) },
            meta.unlocked, meta.carry
        )
    }

    private suspend fun save(before: Snapshot, after: Snapshot) {
        val senses = after.progress.values.filter { it != before.progress[it.sense_id] }
        val days = after.daily.values.filter { it != before.daily[it.date] }
        if (senses.isNotEmpty()) dao.upsertSenses(senses.map { SenseRow(it.sense_id, kabosuJson.encodeToString(it)) })
        if (days.isNotEmpty()) dao.upsertDays(days.map { DailyRow(it.date, kabosuJson.encodeToString(it)) })
        if (before.unlocked != after.unlocked || before.carry != after.carry) {
            dao.upsertMetadata(MetadataRow(payload = kabosuJson.encodeToString(Metadata(after.unlocked, after.carry))))
        }
    }
}
