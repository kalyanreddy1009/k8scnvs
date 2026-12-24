// SPDX-License-Identifier: AGPL-3.0-only
import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { openApp, replaceOccurrenceInEditor } from './helpers'
import { lessonCatalog } from '../src/learning/catalog'

const requiredLessons = [
  { id: 'deployments', nodes: 4 },
  { id: 'services', nodes: 3 },
  { id: 'configmaps-secrets', nodes: 3 },
] as const

async function openLesson(page: Page, theme: 'dark' | 'light', id: string) {
  await openApp(page, theme)
  await page.getByRole('button', { name: 'Learning Lab', exact: true }).click()
  const lesson = lessonCatalog.find((candidate) => candidate.id === id)!
  if (id !== 'deployments') await page.getByRole('button', { name: new RegExp(lesson.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).click()
  await page.getByRole('button', { name: /^(Start lesson|Resume lesson)$/ }).click()
  await expect(page.locator('.change-summary')).toContainText('Initial analysis')
  return lesson
}

async function markPart(page: Page, name: string) {
  await page.getByRole('tab', { name, exact: true }).click()
  await page.getByRole('button', { name: 'Mark part complete', exact: true }).click()
}

for (const theme of ['dark', 'light'] as const) {
  for (const { id, nodes } of requiredLessons) {
    test(`${theme}: ${id} completes all eight parts with real Monaco and saved progress`, async ({ page }) => {
      test.setTimeout(120000)
      const lesson = await openLesson(page, theme, id)

      await markPart(page, 'Concept')
      await page.getByRole('tab', { name: 'Example YAML', exact: true }).click()
      await expect(page.locator('.monaco-editor :is(.native-edit-context, textarea.inputarea)')).toBeAttached()
      await page.getByRole('button', { name: 'Mark part complete', exact: true }).click()

      await page.getByRole('tab', { name: 'Live diagram', exact: true }).click()
      await expect(page.locator('.react-flow__node')).toHaveCount(nodes)
      await expect(page.locator('.graph-state')).toHaveCount(0)
      await page.getByRole('button', { name: 'Mark part complete', exact: true }).click()

      await page.getByRole('tab', { name: 'Resources', exact: true }).click()
      const resource = page.locator('.lesson-resources button').first()
      await resource.click()
      await expect(page.getByRole('complementary', { name: 'Selection inspector' })).toBeVisible()
      await page.getByRole('button', { name: 'Mark part complete', exact: true }).click()

      await markPart(page, 'Execution flow')

      await page.getByRole('tab', { name: 'Experiment', exact: true }).click()
      await replaceOccurrenceInEditor(
        page, lesson.experiment.find, lesson.experiment.replacement, lesson.experiment.occurrence,
      )
      await expect(page.locator('.change-summary')).not.toContainText('Initial analysis')
      if (id === 'services') {
        await expect(page.locator('.disconnected-overlay')).toContainText('Disconnected relationships (Simulated overlay)')
        await expect(page.locator('.disconnected-overlay')).toContainText('#selector')
      }
      await page.getByRole('button', { name: 'Mark part complete', exact: true }).click()

      await page.getByRole('tab', { name: 'Knowledge check', exact: true }).click()
      const answer = lesson.check.options.find((option) => option.id === lesson.check.answerId)!
      await page.getByRole('radio', { name: answer.text, exact: true }).check()
      await expect(page.locator('.knowledge-check')).toContainText('Correct.')

      await page.getByRole('tab', { name: 'Practical challenge', exact: true }).click()
      await replaceOccurrenceInEditor(
        page, lesson.challenge.find, lesson.challenge.replacement, lesson.challenge.occurrence,
      )
      await expect(page.locator('.change-summary')).toContainText(
        id === 'deployments' ? 'scaled from 4 to 5' : id === 'services' ? '2 relationships added' : 'Added explicit relationship',
      )
      await page.getByRole('button', { name: 'Validate against the real graph', exact: true }).click()
      await expect(page.locator('.lab-notice')).toContainText('Challenge complete')
      await expect(page.locator('.lesson-heading')).toContainText('8/8 parts complete')
      if (id === 'services') await expect(page.locator('.disconnected-overlay')).toHaveCount(0)

      await page.getByRole('button', { name: 'Architecture Studio', exact: true }).click()
      await expect(page.locator('.monaco-editor :is(.native-edit-context, textarea.inputarea)')).toBeAttached()
      await page.locator('.monaco-editor :is(.native-edit-context, textarea.inputarea)').focus()
      await page.locator('.monaco-editor :is(.native-edit-context, textarea.inputarea)').press('Control+f')
      await page.getByRole('textbox', { name: 'Find', exact: true }).fill('replicas: 3')
      await expect(page.locator('.view-line').filter({ hasText: 'replicas: 3' })).toBeVisible()
      await page.getByRole('textbox', { name: 'Find', exact: true }).press('Escape')
      await page.getByRole('button', { name: 'Learning Lab', exact: true }).click()
      await expect(page.locator('.lesson-heading')).toContainText('8/8 parts complete')
      // Progress belongs to the project, so the project has to be stored before the page goes away.
      // The status label cannot tell: with a Secret it reads "Not saved" throughout.
      await expect.poll(() => page.evaluate(async () => {
        const { ProjectRepository } = await import('/src/persistence/projectRepository.ts')
        return (await new ProjectRepository().listProjects()).length
      }), { timeout: 60000 }).toBe(1)
      await page.reload()
      await page.getByRole('button', { name: 'Learning Lab', exact: true }).click()
      await expect(page.locator('.lesson-heading')).toContainText('8/8 parts complete')
      await expect(page.getByRole('button', { name: 'Resume lesson', exact: true })).toBeVisible()

      if (id === 'configmaps-secrets') {
        await page.getByLabel('Export project and diagram').click()
        const downloadPromise = page.waitForEvent('download')
        await page.getByRole('button', { name: 'Learning progress (JSON)', exact: true }).click()
        const download = await downloadPromise
        const report = JSON.parse(await readFile((await download.path())!, 'utf8'))
        expect(report.format).toBe('k8scnvs-learning-v1')
        expect(report.progress.lessons[id].completedParts).toHaveLength(8)
        expect(JSON.stringify(report)).not.toContain('lesson-config-secret-never-export')
      }
    })
  }
}
