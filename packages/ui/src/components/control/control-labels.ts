import type { WorkFlag, WorkSource, WorkStage } from "@codenomad/api-types"
import type { WorkState } from "../../lib/highway"

export const stageKey = (stage: WorkStage) => `control.stage.${stage}` as never
export const stateKey = (state: WorkState) => `monitor.state.${state}` as never
export const flagKey = (flag: WorkFlag) => `control.flag.${flag}` as never
export const toolKey = (tool: WorkSource["tool"]) => `control.tool.${tool}` as never
