import { Module } from '@nestjs/common';

import { AgentProfileModule } from 'src/modules/agent-profile/agent-profile.module';
import { LeadDeduplicationModule } from 'src/modules/lead/lead-deduplication.module';
import { PersonCreateManyPostQueryHook } from 'src/modules/lead/query-hooks/person-create-many.post-query.hook';
import { PersonCreateManyPreQueryHook } from 'src/modules/lead/query-hooks/person-create-many.pre-query.hook';
import { PersonCreateOnePostQueryHook } from 'src/modules/lead/query-hooks/person-create-one.post-query.hook';
import { PersonCreateOnePreQueryHook } from 'src/modules/lead/query-hooks/person-create-one.pre-query.hook';
import { PersonUpdateOnePreQueryHook } from 'src/modules/lead/query-hooks/person-update-one.pre-query.hook';

// Brokerage stores leads as person records, so lead ownership hooks key on person
@Module({
  imports: [AgentProfileModule, LeadDeduplicationModule],
  providers: [
    PersonCreateOnePreQueryHook,
    PersonCreateManyPreQueryHook,
    PersonCreateOnePostQueryHook,
    PersonCreateManyPostQueryHook,
    PersonUpdateOnePreQueryHook,
  ],
})
export class PersonQueryHookModule {}
