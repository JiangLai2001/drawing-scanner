import { useCallback, useEffect, useRef } from 'react'
import type { WorkerRequest, WorkerResponse } from '@/lib/worker-protocol'

type Done = Extract<WorkerResponse, { type: 'done' }>
type DoneOf<T extends WorkerRequest['type']> = Extract<Done, { kind: T }>
type WithId = Extract<WorkerRequest, { id: number }>
type RequestBody = {
  [K in WithId['type']]: Omit<Extract<WithId, { type: K }>, 'id'>
}[WithId['type']]

interface Pending {
  resolve: (value: Done) => void
  reject: (err: Error) => void
  onProgress?: (stage: string, progress: number) => void
}

export type ProgressHandler = (stage: string, progress: number) => void

/** 扫描 Worker 的 Promise 封装：同一 id 的 done / progress / error 回包分发到对应请求 */
export function useScanWorker() {
  const workerRef = useRef<Worker | null>(null)
  const pending = useRef(new Map<number, Pending>())
  const seq = useRef(0)

  useEffect(() => {
    const worker = new Worker(new URL('../workers/scan.worker.ts', import.meta.url), {
      type: 'module',
    })
    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data
      const p = pending.current.get(msg.id)
      if (!p) return
      if (msg.type === 'progress') {
        p.onProgress?.(msg.stage, msg.progress)
        return
      }
      pending.current.delete(msg.id)
      if (msg.type === 'error') p.reject(new Error(msg.message))
      else p.resolve(msg)
    }
    worker.onerror = (event) => {
      const err = new Error(event.message || '图像处理线程异常退出')
      for (const p of pending.current.values()) p.reject(err)
      pending.current.clear()
    }
    workerRef.current = worker
    return () => {
      worker.terminate()
      workerRef.current = null
      for (const p of pending.current.values()) p.reject(new Error('已取消'))
      pending.current.clear()
    }
  }, [])

  const request = useCallback(
    <T extends WithId['type']>(
      msg: Extract<RequestBody, { type: T }>,
      onProgress?: ProgressHandler,
    ): Promise<DoneOf<T>> =>
      new Promise((resolve, reject) => {
        const worker = workerRef.current
        if (!worker) {
          reject(new Error('Worker 尚未就绪'))
          return
        }
        const id = ++seq.current
        pending.current.set(id, { resolve: resolve as Pending['resolve'], reject, onProgress })
        const payload = { ...msg, id }
        if ('bitmap' in msg && msg.bitmap instanceof ImageBitmap) {
          worker.postMessage(payload, [msg.bitmap])
        } else {
          worker.postMessage(payload)
        }
      }),
    [],
  )

  const release = useCallback((sourceId: string) => {
    workerRef.current?.postMessage({ type: 'release', sourceId } satisfies WorkerRequest)
  }, [])

  return { request, release }
}

export type ScanWorkerApi = ReturnType<typeof useScanWorker>
