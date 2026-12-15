import { useEffect, useState } from 'react'
import type { UpdateState } from '../../../shared/types'

export function useUpdateState(): UpdateState {
  const [state, setState] = useState<UpdateState>({ status: 'unsupported' })
  useEffect(() => {
    window.api.getUpdateState().then(setState)
    return window.api.onUpdateState(setState)
  }, [])
  return state
}
