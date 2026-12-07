import { Module } from '@nestjs/common';

import { CoreEntityCacheModule } from 'src/engine/core-entity-cache/core-entity-cache.module';
import { ApplicationModule } from 'src/engine/core-modules/application/application.module';
import { RecordCrudModule } from 'src/engine/core-modules/record-crud/record-crud.module';
import { DuplicateLeadAbsorptionService } from 'src/modules/lead/services/duplicate-lead-absorption.service';

@Module({
  imports: [ApplicationModule, CoreEntityCacheModule, RecordCrudModule],
  providers: [DuplicateLeadAbsorptionService],
  exports: [DuplicateLeadAbsorptionService],
})
export class LeadDeduplicationModule {}
