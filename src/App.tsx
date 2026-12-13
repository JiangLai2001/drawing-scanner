import { useCallback, useEffect, useState } from 'react'
import { CropModal } from '@/components/CropModal'
import { LaserScanStage } from '@/components/LaserScanStage'
import { LiveCamera, type CapturedShot } from '@/components/LiveCamera'
import { ReviewStage } from '@/components/ReviewStage'
import { Toaster } from '@/components/Toaster'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ScannerContext, useScanner, useScannerContext } from '@/hooks/useScanner'

type FlowStage = 'camera' | 'laser' | 'review'

function ScannerFlow() {
  const scanner = useScannerContext()
  const [stage, setStage] = useState<FlowStage>('camera')
  const [laserPageId, setLaserPageId] = useState<string | null>(null)
  const [retakePageId, setRetakePageId] = useState<string | null>(null)

  const hdMode = scanner.settings.renderSize >= 3000

  // 支持电脑端直接粘贴图片进入激光扫描 → A4 审阅
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = e.clipboardData?.files
      if (files?.length) {
        e.preventDefault()
        const firstId = scanner.importFiles(files, retakePageId)
        setRetakePageId(null)
        if (firstId) {
          if (files.length === 1) {
            setLaserPageId(firstId)
            setStage('laser')
          } else {
            setStage('review')
          }
        }
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [retakePageId, scanner])

  const handleCapture = useCallback(
    (shot: CapturedShot, multiMode: boolean) => {
      const targetReplace = retakePageId
      setRetakePageId(null)
      const pageId = scanner.captureShot(shot, targetReplace)
      if (multiMode && !targetReplace) {
        // 多页连拍：保持在实时相机界面，左下角缩略图角标累加
        return
      }
      setLaserPageId(pageId)
      setStage('laser')
    },
    [retakePageId, scanner],
  )

  const handleImportFiles = useCallback(
    (files: FileList) => {
      const count = files.length
      const targetReplace = retakePageId
      setRetakePageId(null)
      const firstId = scanner.importFiles(files, targetReplace)
      if (!firstId) return
      if (count === 1) {
        setLaserPageId(firstId)
        setStage('laser')
      } else {
        setStage('review')
      }
    },
    [retakePageId, scanner],
  )

  const pages = scanner.pages
  const activePage = pages.find((p) => p.id === scanner.selectedId) ?? pages[pages.length - 1]
  const activeIndex = activePage ? pages.indexOf(activePage) : 0
  const laserPage = pages.find((p) => p.id === laserPageId) ?? activePage
  const latestThumb = pages[pages.length - 1]?.thumb ?? null

  // 如果所有页面被删空，自动回到实时相机页
  useEffect(() => {
    if (stage === 'review' && pages.length === 0) {
      setStage('camera')
    }
  }, [pages.length, stage])

  // 如果激光扫描期间处理出错，直接切到审阅或回退相机以便用户重试
  useEffect(() => {
    if (stage === 'laser' && laserPage?.status === 'error') {
      setStage(pages.length > 0 ? 'review' : 'camera')
    }
  }, [laserPage?.status, pages.length, stage])

  if (scanner.editor) {
    return (
      <CropModal
        editor={scanner.editor}
        onChangeQuad={scanner.setQuad}
        onRedetect={() => void scanner.redetect()}
        onFullImage={scanner.setFullQuad}
        onRotate90={() => void scanner.rotate(90)}
        onCancel={scanner.cancelEditor}
        onSave={() => void scanner.saveEditor()}
      />
    )
  }

  if (stage === 'laser' && laserPage) {
    return (
      <LaserScanStage
        sourceBlob={laserPage.source}
        rawBlob={laserPage.rawPreview}
        enhancedBlob={laserPage.master}
        width={laserPage.width}
        height={laserPage.height}
        ready={laserPage.status === 'ready'}
        onComplete={() => setStage('review')}
      />
    )
  }

  if (stage === 'review' && activePage) {
    return (
      <ReviewStage
        scanner={scanner}
        page={activePage}
        index={activeIndex}
        onContinueShoot={() => {
          setRetakePageId(null)
          setStage('camera')
        }}
        onRetakeCurrent={() => {
          setRetakePageId(activePage.id)
          setStage('camera')
        }}
      />
    )
  }

  return (
    <LiveCamera
      onDetectFrame={scanner.detectLiveFrame}
      onWarmup={scanner.warmupModel}
      onCapture={handleCapture}
      onImportFiles={handleImportFiles}
      pageCount={pages.length}
      latestThumb={latestThumb}
      onOpenReview={() => {
        if (pages.length > 0) setStage('review')
      }}
      hdMode={hdMode}
      onToggleHd={() => scanner.setSettings({ renderSize: hdMode ? 2200 : 3000 })}
    />
  )
}

export function App() {
  const scanner = useScanner()
  return (
    <TooltipProvider delayDuration={300}>
      <Toaster>
        <ScannerContext.Provider value={scanner}>
          <ScannerFlow />
        </ScannerContext.Provider>
      </Toaster>
    </TooltipProvider>
  )
}
