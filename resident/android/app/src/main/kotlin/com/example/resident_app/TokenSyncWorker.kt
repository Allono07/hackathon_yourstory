package com.example.resident_app

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters

// Retained so already-enqueued jobs from old releases terminate without sending credentials.
class TokenSyncWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result = Result.success()
}
