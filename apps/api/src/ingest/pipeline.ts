import type { EventPipeline, EventStage } from '../ports'

export function createPipeline(stages: EventStage[]): EventPipeline {
  return {
    async run(tx, changedIds) {
      let changed = new Set(changedIds)
      for (const stage of stages) changed = new Set([...changed, ...await stage.run(tx, [...changed])])
      return [...changed]
    },
  }
}
