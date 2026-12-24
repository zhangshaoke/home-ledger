import type { PrismaClient } from '../generated/client'
import { CategoriesService } from '../modules/categories/categories.service'
import { hidingStage } from '../modules/hidden/hidden'
import { fundStage } from '../modules/investments/funds'
import { tradeLinkStage } from '../modules/investments/links'
import { Matching } from '../modules/matching/matching'
import { Imports } from './imports'
import { peopleStage } from './people'
import { createPipeline } from './pipeline'

export function createIntake(db: PrismaClient, dataDir: string) {
  const matching = new Matching()
  const categories = new CategoriesService(db)
  const pipeline = createPipeline([matching, fundStage, tradeLinkStage, hidingStage, categories.categorizer, peopleStage])
  return { imports: new Imports(db, dataDir, undefined, pipeline), matching, categories, pipeline }
}
