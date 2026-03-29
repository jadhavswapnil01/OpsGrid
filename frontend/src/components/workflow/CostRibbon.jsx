// frontend/src/components/workflow/CostRibbon.jsx
// ==================================================
// Live cost / token stats ribbon — extracted from WorkflowDetail.jsx.
// Three stat cards: total cost, tokens in, tokens out.
// activeCost / activeTokensOut: running estimate while an agent is executing.

import { Card } from '../ui'
import { fmtCost, fmtTokens } from '../../utils/helpers'

export default function CostRibbon({
  liveStats = {},
  isRunning = false,
  activeCost = 0,
  activeTokensOut = 0,
}) {
  const { cost_usd = 0, tokens_in = 0, tokens_out = 0 } = liveStats

  const displayCost      = cost_usd + activeCost
  const displayTokensOut = tokens_out + activeTokensOut
  const hasLiveEstimate  = isRunning && activeCost > 0

  return (
    <div className="grid grid-cols-3 gap-4">
      <Card className="text-center py-3">
        <div className="text-xs text-gray-500 mb-1">
          Total Cost
          {hasLiveEstimate && (
            <span className="ml-1 text-[10px] text-blue-400 animate-pulse">● live</span>
          )}
        </div>
        <div
          className={`text-xl font-bold text-yellow-400 transition-all
            ${hasLiveEstimate ? 'animate-pulse' : ''}`}
        >
          {fmtCost(displayCost)}
        </div>
      </Card>

      <Card className="text-center py-3">
        <div className="text-xs text-gray-500 mb-1">Tokens In</div>
        <div className="text-xl font-bold text-green-400">{fmtTokens(tokens_in)}</div>
      </Card>

      <Card className="text-center py-3">
        <div className="text-xs text-gray-500 mb-1">
          Tokens Out
          {isRunning && activeTokensOut > 0 && (
            <span className="ml-1 text-[10px] text-blue-400 animate-pulse">● est</span>
          )}
        </div>
        <div className="text-xl font-bold text-blue-400">{fmtTokens(displayTokensOut)}</div>
      </Card>
    </div>
  )
}