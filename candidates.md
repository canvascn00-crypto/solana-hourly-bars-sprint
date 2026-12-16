# Variants — Solana Hourly Bars (dev window 136 bars, all 7 symbols down 3-15%)
Buy-and-hold baseline dev: -869.34 USDC, 7 trades (guardrail trades<8 not met), maxDD 10.9%.
Past winners: final window is forward 72h, no past winner to copy; house baselines in kit read (momentum/EMA/RSI/ADX/MACD).
Local simulator grid (lookback/topN/rebalance/min-momentum) + grade-local process driver:
- A SELECTED regime momentum, MIN_MOM12=+2%: dev -83.41 USDC, 13 trades, 5 symbols, maxDD 1.6%, guardrails met, beats BH by ~786. Full size only in confirmed uptrend, $150 probes otherwise.
- B MIN_MOM12=+1.5%: dev -179.61 USDC, 19 trades, maxDD 2.2%. More upside capture, more chop losses.
- C MIN_MOM12=+2.5%: dev -78.49 USDC, 12 trades. Best dev, latest rally entry; dev is one falling window, choosing C would overfit it.
- D plain cross-sectional momentum top3/24h rebalance (house baseline style): simulator dev about -256 USDC, always invested, loses in falling final.
Choice A balances falling-final survival (near cash, beats BH) with rising-final capture (bar-6 early trigger + 24% x3).
Review revision (DeepSeek REVISE): breadth hedge (halve weight when mean 24h momentum of 7 symbols <0) + early trigger 6h>+3%. Revised dev: -91.69 USDC, 13 trades, maxDD 1.48%, guardrails met, reproduced byte for byte. Slightly worse dev than A, kept for broad-drawdown protection; MIN_MOM kept +2% (reviewer noted +2.5% not clearly better on rising final).
