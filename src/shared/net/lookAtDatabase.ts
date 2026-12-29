import { supabase } from '../../integrations/supabase/client'
import { lookNow } from './dbBreak'

/** One small read, only to hear whether the database answers again (dbBreak): any answer of its own will do. */
export async function lookAtDatabase(): Promise<void> {
  lookNow()
  await supabase.from('day_targets').select('user_id').limit(1)
}
