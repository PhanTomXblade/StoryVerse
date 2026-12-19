import { Switch, View } from 'react-native';
import { type Character, type GenerationProvider, type ReplyLength, type Setup } from '../services/types';
import { colors, Field, Panel, row, Tag, Type } from './ui';

const labels = { name: 'Your character name', appearance: 'Appearance', personality: 'Personality', role: 'Role in this world', scenario: 'Opening scenario', writingStyle: 'Writing style' } as const;
const replyLengths = [
  { value: 'short', label: 'Short', range: '25–60' },
  { value: 'balanced', label: 'Balanced', range: '70–160' },
  { value: 'long', label: 'Long', range: '180–320' },
] as const;

export function ModelPicker({ value = 'groq', change }: { value?: GenerationProvider; change: (value: GenerationProvider) => void }) {
  return <Panel>
    <Type kind="title">AI model</Type>
    <View style={[row, { flexWrap: 'wrap' }]}>
      <Tag label="Groq" selected={value === 'groq'} onPress={() => change('groq')} />
      <Tag label="Local LoRA v1" selected={value === 'local'} onPress={() => change('local')} />
    </View>
    {value === 'local' && <Type kind="muted">Text only. Runs on the computer hosting StoryVerse.</Type>}
  </Panel>;
}

export function ReplyLengthPicker({ value = 'balanced', change }: { value?: ReplyLength; change: (value: ReplyLength) => void }) {
  const selected = replyLengths.find(option => option.value === value);
  return <Panel>
    <Type kind="title">AI reply length</Type>
    <View style={[row, { flexWrap: 'wrap' }]}>
      {replyLengths.map(option => <Tag key={option.value} label={option.label} selected={value === option.value} onPress={() => change(option.value)} />)}
    </View>
    {selected && <Type kind="muted">About {selected.range} words per reply</Type>}
  </Panel>;
}

export function RoleplaySetup({ form, change, cast }: { form: Setup; change: (form: Setup) => void; cast: Character[] }) {
  return <Panel>
    <Type kind="title">Roleplay setup</Type>
    {(Object.keys(labels) as (keyof typeof labels)[]).map(key => <Field key={key} label={labels[key]} multiline={key === 'scenario'} value={form[key]} onChangeText={value => change({ ...form, [key]: value })} />)}
    {!!cast.length && <><Type kind="label">Active characters</Type><View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {cast.map(item => <Tag key={item.name} label={item.name} selected={form.activeCharacters.includes(item.name)} onPress={() => {
        const activeCharacters = form.activeCharacters.includes(item.name) ? form.activeCharacters.filter(name => name !== item.name) : [...form.activeCharacters, item.name];
        change({ ...form, activeCharacters });
      }} />)}
    </View></>}
    <View style={[row, { justifyContent: 'space-between' }]}><Type>Include a narrator</Type><Switch accessibilityLabel="Include a narrator" value={form.narrator} onValueChange={narrator => change({ ...form, narrator })} thumbColor={colors.violet} /></View>
  </Panel>;
}

