import { Module } from '@nestjs/common';

import { ApplicationModule } from 'src/engine/core-modules/application/application.module';
import { RecordCrudModule } from 'src/engine/core-modules/record-crud/record-crud.module';
import { AgentProfileModule } from 'src/modules/agent-profile/agent-profile.module';
import { PersonCreateManyPostQueryHook } from 'src/modules/lead/query-hooks/person-create-many.post-query.hook';
import { PersonCreateManyPreQueryHook } from 'src/modules/lead/query-hooks/person-create-many.pre-query.hook';
import { PersonCreateOnePostQueryHook } from 'src/modules/lead/query-hooks/person-create-one.post-query.hook';
import { PersonCreateOnePreQueryHook } from 'src/modules/lead/query-hooks/person-create-one.pre-query.hook';
import { PersonUpdateOnePreQueryHook } from 'src/modules/lead/query-hooks/person-update-one.pre-query.hook';
import { DuplicateLeadAbsorptionService } from 'src/modules/lead/services/duplicate-lead-absorption.service';

// Brokerage stores leads as person records, so lead ownership hooks key on person
@Module({
  imports: [AgentProfileModule, ApplicationModule, RecordCrudModule],
  providers: [
    PersonCreateOnePreQueryHook,
    PersonCreateManyPreQueryHook,
    PersonCreateOnePostQueryHook,
    PersonCreateManyPostQueryHook,
    PersonUpdateOnePreQueryHook,
    DuplicateLeadAbsorptionService,
  ],
})
export class PersonQueryHookModule {}
