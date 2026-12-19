import { Command } from 'nest-commander';

import { ProvisionedWorkspaceCommandRunner } from 'src/database/commands/command-runners/provisioned-workspace.command-runner';
import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { type RunOnWorkspaceArgs } from 'src/database/commands/command-runners/workspace.command-runner';
import { OmniaPermissionsVerificationService } from 'src/database/commands/upgrade-version-command/omnia/verify-permissions/services/omnia-permissions-verification.service';
import { reportOmniaPermissionsViolationsOrThrow } from 'src/database/commands/upgrade-version-command/omnia/verify-permissions/utils/report-omnia-permissions-violations-or-throw.util';
import { RegisteredWorkspaceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-workspace-command.decorator';

// W9 again as the last 2.69 workspace step: 2.59 to 2.69 rewrote row-level rules, roles and
// grants, so the access contract is re-checked on the final state before serving traffic
@RegisteredWorkspaceCommand('2.69.0', 1798100009000)
@Command({
  name: 'upgrade:2-69:omnia-reverify-permissions',
  description:
    'Fail the upgrade when row level permission rules, PHI object grants or permission-gated commands break the Omnia access contract after the 2.69 upgrade',
})
export class OmniaReverifyPermissionsUpgradeCommand extends ProvisionedWorkspaceCommandRunner {
  constructor(
    protected readonly workspaceIteratorService: WorkspaceIteratorService,
    private readonly omniaPermissionsVerificationService: OmniaPermissionsVerificationService,
  ) {
    super(workspaceIteratorService);
  }

  override async runOnWorkspace({
    workspaceId,
    options,
  }: RunOnWorkspaceArgs): Promise<void> {
    const violations =
      await this.omniaPermissionsVerificationService.verifyWorkspace({
        workspaceId,
      });

    reportOmniaPermissionsViolationsOrThrow({
      logger: this.logger,
      workspaceId,
      violations,
      isDryRun: options.dryRun ?? false,
    });
  }
}
