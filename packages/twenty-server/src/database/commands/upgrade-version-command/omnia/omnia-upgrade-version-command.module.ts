import { Module } from '@nestjs/common';

import { WorkspaceIteratorModule } from 'src/database/commands/command-runners/workspace-iterator.module';
import { OmniaAddUserWorkspaceIdToImportJobFastInstanceCommand } from 'src/database/commands/upgrade-version-command/omnia/2-58-instance-command-fast-1794500000000-omnia-add-user-workspace-id-to-import-job';
import { OmniaTranslateScopedRowLevelPermissionsCommand } from 'src/database/commands/upgrade-version-command/omnia/2-58-workspace-command-1794337540400-omnia-translate-scoped-row-level-permissions.command';
import { OmniaBackfillCustomObjectSearchFieldsCommand } from 'src/database/commands/upgrade-version-command/omnia/2-58-workspace-command-1794500001000-omnia-backfill-custom-object-search-fields.command';
import { OmniaSetRecordingFieldDisplayAsAudioCommand } from 'src/database/commands/upgrade-version-command/omnia/2-58-workspace-command-1794500002000-omnia-set-recording-field-display-as-audio.command';
import { OmniaConsolidateStandardDeleteCommandMenuItemsCommand } from 'src/database/commands/upgrade-version-command/omnia/2-58-workspace-command-1794500003000-omnia-consolidate-standard-delete-command-menu-items.command';
import { OmniaMigrateOneToManyViewFiltersCommand } from 'src/database/commands/upgrade-version-command/omnia/2-58-workspace-command-1794500004000-omnia-migrate-one-to-many-view-filters.command';
import { OmniaSyncDashboardAudienceCommand } from 'src/database/commands/upgrade-version-command/omnia/2-58-workspace-command-1794500005000-omnia-sync-dashboard-audience.command';
import { OmniaPurgeLegacyExportFilesCommand } from 'src/database/commands/upgrade-version-command/omnia/2-58-workspace-command-1794500007000-omnia-purge-legacy-export-files.command';
import { OmniaRestoreStandardObjectPermissionLockdownCommand } from 'src/database/commands/upgrade-version-command/omnia/2-58-workspace-command-1794500008000-omnia-restore-standard-object-permission-lockdown.command';
import { OmniaVerifyPermissionsUpgradeCommand } from 'src/database/commands/upgrade-version-command/omnia/2-58-workspace-command-1794500009000-omnia-verify-permissions.command';
import { OmniaDropFieldMetadataRequiredConditionCommand } from 'src/database/commands/upgrade-version-command/omnia/2-58-workspace-command-1798100002000-omnia-drop-field-metadata-required-condition.command';
import { OmniaDropReconciliationCommand } from 'src/database/commands/upgrade-version-command/omnia/2-58-workspace-command-1798100003000-omnia-drop-reconciliation.command';
import { OmniaSetAsideRelationSubFieldColumnsCommand } from 'src/database/commands/upgrade-version-command/omnia/2-58-workspace-command-1798100004000-omnia-set-aside-relation-sub-field-columns.command';
import { OmniaDropRetiredSidebarAndSubFieldColumnsFastInstanceCommand } from 'src/database/commands/upgrade-version-command/omnia/2-69-instance-command-fast-1798100006000-omnia-drop-retired-sidebar-and-sub-field-columns';
import { OmniaAttachRelationSubFieldHelperFormulasCommand } from 'src/database/commands/upgrade-version-command/omnia/2-69-workspace-command-1798100008000-omnia-attach-relation-sub-field-helper-formulas.command';
import { OmniaReverifyPermissionsUpgradeCommand } from 'src/database/commands/upgrade-version-command/omnia/2-69-workspace-command-1798100009000-omnia-reverify-permissions.command';
import { OmniaConvertRelationSubFieldColumnsCommand } from 'src/database/commands/upgrade-version-command/omnia/2-59-workspace-command-1798100005000-omnia-convert-relation-sub-field-columns.command';
import { OmniaPrioritizeInitialObjectViewsCommand } from 'src/database/commands/upgrade-version-command/omnia/2-58-workspace-command-1795231988000-omnia-prioritize-initial-object-views.command';
import { OmniaAddLeadSourceCostPerLeadFieldCommand } from 'src/database/commands/upgrade-version-command/omnia/2-58-workspace-command-1796660572126-omnia-add-lead-source-cost-per-lead-field.command';
import { OmniaFinalizeRolePermissionFlagCutoverCatchUpFastInstanceCommand } from 'src/database/commands/upgrade-version-command/omnia/2-8-instance-command-fast-1798100000000-omnia-finalize-role-permission-flag-cutover-catch-up';
import { OmniaPermissionsVerificationService } from 'src/database/commands/upgrade-version-command/omnia/verify-permissions/services/omnia-permissions-verification.service';
import { ApplicationModule } from 'src/engine/core-modules/application/application.module';
import { FeatureFlagModule } from 'src/engine/core-modules/feature-flag/feature-flag.module';
import { FieldMetadataModule } from 'src/engine/metadata-modules/field-metadata/field-metadata.module';
import { ObjectMetadataModule } from 'src/engine/metadata-modules/object-metadata/object-metadata.module';
import { ViewFieldModule } from 'src/engine/metadata-modules/view-field/view-field.module';
import { WorkspaceCacheModule } from 'src/engine/workspace-cache/workspace-cache.module';
import { WorkspaceMigrationModule } from 'src/engine/workspace-manager/workspace-migration/workspace-migration.module';
import { DashboardAudienceModule } from 'src/modules/dashboard/dashboard-audience/dashboard-audience.module';

@Module({
  imports: [
    ApplicationModule,
    DashboardAudienceModule,
    FeatureFlagModule,
    FieldMetadataModule,
    ObjectMetadataModule,
    ViewFieldModule,
    WorkspaceCacheModule,
    WorkspaceIteratorModule,
    WorkspaceMigrationModule,
  ],
  providers: [
    OmniaFinalizeRolePermissionFlagCutoverCatchUpFastInstanceCommand,
    OmniaAddUserWorkspaceIdToImportJobFastInstanceCommand,
    OmniaDropRetiredSidebarAndSubFieldColumnsFastInstanceCommand,
    OmniaTranslateScopedRowLevelPermissionsCommand,
    OmniaBackfillCustomObjectSearchFieldsCommand,
    OmniaSetRecordingFieldDisplayAsAudioCommand,
    OmniaConsolidateStandardDeleteCommandMenuItemsCommand,
    OmniaMigrateOneToManyViewFiltersCommand,
    OmniaSyncDashboardAudienceCommand,
    OmniaPurgeLegacyExportFilesCommand,
    OmniaRestoreStandardObjectPermissionLockdownCommand,
    OmniaVerifyPermissionsUpgradeCommand,
    OmniaPrioritizeInitialObjectViewsCommand,
    OmniaAddLeadSourceCostPerLeadFieldCommand,
    OmniaDropFieldMetadataRequiredConditionCommand,
    OmniaDropReconciliationCommand,
    OmniaSetAsideRelationSubFieldColumnsCommand,
    OmniaConvertRelationSubFieldColumnsCommand,
    OmniaAttachRelationSubFieldHelperFormulasCommand,
    OmniaReverifyPermissionsUpgradeCommand,
    OmniaPermissionsVerificationService,
  ],
})
export class OmniaUpgradeVersionCommandModule {}
