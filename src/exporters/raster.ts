// SPDX-License-Identifier: AGPL-3.0-only
import type { DiagramDocument } from './diagram'
import { createJpegPdf } from './pdf'

const MAX_DIMENSION = 8192
const MAX_PIXELS = 16_777_216

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('The browser could not rasterize the exported SVG.'))
    image.src = url
  })
}

function canvasBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error(`The browser could not create ${type} data.`))
    }, type, quality)
  })
}

async function rasterize(diagram: DiagramDocument): Promise<{ canvas: HTMLCanvasElement; url: string }> {
  const scale = Math.min(
    1,
    MAX_DIMENSION / diagram.width,
    MAX_DIMENSION / diagram.height,
    Math.sqrt(MAX_PIXELS / (diagram.width * diagram.height)),
  )
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(diagram.width * scale))
  canvas.height = Math.max(1, Math.round(diagram.height * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas rendering is unavailable in this browser.')
  const url = URL.createObjectURL(new Blob([diagram.svg], { type: 'image/svg+xml;charset=utf-8' }))
  try {
    const image = await loadImage(url)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return { canvas, url }
  } catch (error) {
    URL.revokeObjectURL(url)
    throw error
  }
}

export async function diagramPng(diagram: DiagramDocument): Promise<Blob> {
  const { canvas, url } = await rasterize(diagram)
  try {
    return await canvasBlob(canvas, 'image/png')
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function diagramPdf(diagram: DiagramDocument): Promise<Blob> {
  const { canvas, url } = await rasterize(diagram)
  try {
    const jpeg = await canvasBlob(canvas, 'image/jpeg', 0.94)
    const bytes = createJpegPdf(new Uint8Array(await jpeg.arrayBuffer()), canvas.width, canvas.height)
    return new Blob([bytes as BlobPart], { type: 'application/pdf' })
  } finally {
    URL.revokeObjectURL(url)
  }
}
