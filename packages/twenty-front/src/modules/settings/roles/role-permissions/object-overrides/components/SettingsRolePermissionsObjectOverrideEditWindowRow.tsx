import { SettingsRolePermissionsObjectOverrideSelectContainer } from '@/settings/roles/role-permissions/object-overrides/components/SettingsRolePermissionsObjectOverrideSelectContainer';
import { OBJECT_OVERRIDE_PANEL_GRID_TEMPLATE_COLUMNS } from '@/settings/roles/role-permissions/object-overrides/constants/ObjectOverridePanelGridTemplateColumns';
import { getRoleWithUpsertedObjectPermission } from '@/settings/roles/role-permissions/object-overrides/utils/getRoleWithUpsertedObjectPermission';
import { settingsDraftRoleFamilyState } from '@/settings/roles/states/settingsDraftRoleFamilyState';
import { Select } from '@/ui/input/components/Select';
import { TableCell } from '@/ui/layout/table/components/TableCell';
import { TableRow } from '@/ui/layout/table/components/TableRow';
import { useAtomFamilyState } from '@/ui/utilities/state/jotai/hooks/useAtomFamilyState';
import { styled } from '@linaria/react';
import { useLingui } from '@lingui/react/macro';
import { isDefined } from 'twenty-shared/utils';
import { IconClockHour8 } from 'twenty-ui/icon';
import { type SelectOption } from 'twenty-ui/primitives/input';
import { OverflowingTextWithTooltip } from 'twenty-ui/primitives/typography';
import { themeCssVariables, useTheme } from 'twenty-ui/theme';

const StyledLabel = styled.span`
  color: ${themeCssVariables.font.color.primary};
  flex-shrink: 0;
`;

type SettingsRolePermissionsObjectOverrideEditWindowRowProps = {
  roleId: string;
  objectMetadataId: string;
  isEditable: boolean;
};

// Omnia policy edit window (contract C3): an object value overrides the role-wide default
export const SettingsRolePermissionsObjectOverrideEditWindowRow = ({
  roleId,
  objectMetadataId,
  isEditable,
}: SettingsRolePermissionsObjectOverrideEditWindowRowProps) => {
  const { t } = useLingui();
  const theme = useTheme();

  const editWindowOptions: SelectOption<number | null>[] = [
    { value: null, label: t`No limit` },
    { value: 5, label: t`5 minutes` },
    { value: 10, label: t`10 minutes` },
    { value: 15, label: t`15 minutes` },
    { value: 60, label: t`1 hour` },
    { value: 240, label: t`4 hours` },
    { value: 720, label: t`12 hours` },
    { value: 1440, label: t`24 hours` },
    { value: 2880, label: t`48 hours` },
    { value: 10080, label: t`7 days` },
  ];

  const [settingsDraftRole, setSettingsDraftRole] = useAtomFamilyState(
    settingsDraftRoleFamilyState,
    roleId,
  );

  const objectPermission = settingsDraftRole.objectPermissions?.find(
    (candidate) => candidate.objectMetadataId === objectMetadataId,
  );

  const roleDefault = settingsDraftRole.editWindowMinutes ?? null;
  const isInherited = !isDefined(objectPermission?.editWindowMinutes);
  const effectiveValue = isInherited
    ? roleDefault
    : objectPermission?.editWindowMinutes;

  const roleDefaultLabel =
    editWindowOptions.find((option) => option.value === roleDefault)?.label ??
    t`${roleDefault} minutes`;

  const handleChange = (value: number | null) => {
    setSettingsDraftRole((currentSettingsDraftRole) =>
      getRoleWithUpsertedObjectPermission(currentSettingsDraftRole, {
        ...currentSettingsDraftRole.objectPermissions?.find(
          (candidate) => candidate.objectMetadataId === objectMetadataId,
        ),
        objectMetadataId,
        editWindowMinutes: value,
      }),
    );
  };

  return (
    <TableRow gridTemplateColumns={OBJECT_OVERRIDE_PANEL_GRID_TEMPLATE_COLUMNS}>
      <TableCell gap={themeCssVariables.spacing[2]} overflow="hidden">
        <IconClockHour8
          size={theme.icon.size.md}
          stroke={theme.icon.stroke.sm}
        />
        <StyledLabel>{t`Edit window`}</StyledLabel>
        {isInherited && isDefined(roleDefault) && (
          <OverflowingTextWithTooltip
            color="tertiary"
            text={`· ${t`Inherited from role (${roleDefaultLabel})`}`}
          />
        )}
      </TableCell>
      <TableCell padding={`0 0 0 ${themeCssVariables.spacing[2]}`}>
        <SettingsRolePermissionsObjectOverrideSelectContainer>
          <Select
            dropdownId={`edit-window-${objectMetadataId}`}
            options={editWindowOptions}
            value={effectiveValue}
            onChange={handleChange}
            disabled={!isEditable}
            selectSizeVariant="small"
            fullWidth
          />
        </SettingsRolePermissionsObjectOverrideSelectContainer>
      </TableCell>
      <TableCell />
    </TableRow>
  );
};
