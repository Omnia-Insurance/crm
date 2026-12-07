import { settingsDataModelFieldSettingsFormSchema } from '@/settings/data-model/fields/forms/validation-schemas/settingsDataModelFieldSettingsFormSchema';
import { settingsFieldFormSchema } from '@/settings/data-model/fields/forms/validation-schemas/settingsFieldFormSchema';
import { FieldMetadataType } from '~/generated-metadata/graphql';

const RECORDING_FIELD_FORM_VALUES = {
  icon: 'IconLink',
  label: 'Recording',
  description: null,
  type: FieldMetadataType.LINKS,
  isUnique: false,
  settings: { displayAs: 'audio', maxNumberOfValues: 2 },
};

describe('settingsDataModelFieldSettingsFormSchema', () => {
  it('keeps displayAs on a LINKS field, so a Settings save keeps the audio player', () => {
    expect(
      settingsDataModelFieldSettingsFormSchema.parse({
        type: FieldMetadataType.LINKS,
        isUnique: false,
        settings: { displayAs: 'audio', maxNumberOfValues: 2 },
      }),
    ).toEqual({
      type: FieldMetadataType.LINKS,
      isUnique: false,
      settings: { displayAs: 'audio', maxNumberOfValues: 2 },
    });
  });

  it('rejects a displayAs value the front cannot render', () => {
    expect(
      settingsDataModelFieldSettingsFormSchema.safeParse({
        type: FieldMetadataType.LINKS,
        isUnique: false,
        settings: { displayAs: 'video', maxNumberOfValues: 2 },
      }).success,
    ).toBe(false);
  });
});

describe('settingsFieldFormSchema', () => {
  it('submits displayAs with the rest of the LINKS settings', () => {
    const parsedFormValues = settingsFieldFormSchema().parse(
      RECORDING_FIELD_FORM_VALUES,
    );

    expect(parsedFormValues).toEqual(
      expect.objectContaining({
        settings: { displayAs: 'audio', maxNumberOfValues: 2 },
      }),
    );
  });
});
