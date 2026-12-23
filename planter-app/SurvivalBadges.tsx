import { useRef, useState } from 'react';
import { Button, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  getSurvivalBadgeProgress,
  isSurvivalSummary,
  type SurvivalSummary,
} from '../lib/gamification/survival-badges';

export default function SurvivalBadges() {
  const [planterId, setPlanterId] = useState('');
  const [summary, setSummary] = useState<SurvivalSummary | null>(null);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const previous = useRef<{ id: string; earned: Set<string> } | null>(null);

  async function loadBadges() {
    const id = planterId.trim();
    const base = process.env.EXPO_PUBLIC_API_BASE_URL?.replace(/\/$/, '');
    if (!/^[1-9][0-9]*$/.test(id) || !Number.isSafeInteger(Number(id))) {
      setMessage('Enter a valid planter ID.');
      return;
    }
    if (!base) {
      console.warn('[survival-badges] API base URL is not configured');
      setSummary(null);
      setMessage('Badge service is not configured. Contact your administrator.');
      return;
    }
    setLoading(true);
    setSummary(null);
    setMessage('Loading verified survival results…');
    try {
      const response = await fetch(
        base + '/api/planters/' + encodeURIComponent(id) + '/survival-badges',
        {
          cache: 'no-store',
        }
      );
      if (response.status === 404) {
        previous.current = null;
        setMessage('Planter not found.');
        return;
      }
      if (!response.ok) throw new Error('Badge service returned ' + response.status);
      const data: unknown = await response.json();
      const result = (data as { summary?: unknown } | null)?.summary;
      if (!isSurvivalSummary(result)) throw new Error('Invalid survival summary');
      const earned = new Set<string>(
        getSurvivalBadgeProgress(result)
          .badges.filter((badge) => badge.earned)
          .map((badge) => badge.id)
      );
      const last = previous.current;
      const newlyEarned =
        last?.id === id
          ? getSurvivalBadgeProgress(result).badges.filter(
              (badge) => badge.earned && !last.earned.has(badge.id)
            )
          : [];
      previous.current = { id, earned };
      setSummary(result);
      setMessage(
        newlyEarned.length
          ? 'Badge unlocked: ' + newlyEarned.map((badge) => badge.name).join(', ')
          : result.assessed
            ? 'Verified survival results updated.'
            : 'No verified survival results yet.'
      );
    } catch {
      console.warn('[survival-badges] Unable to load verified survival results');
      setMessage('Unable to load badges. Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  }

  const progress = summary ? getSurvivalBadgeProgress(summary) : null;
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.title}>
        Tree survival badges
      </Text>
      <Text style={styles.description}>Earn badges through verified survival outcomes.</Text>
      <TextInput
        style={styles.input}
        accessibilityLabel="Planter ID"
        placeholder="Planter ID"
        keyboardType="number-pad"
        value={planterId}
        editable={!loading}
        onChangeText={(value) => {
          setPlanterId(value);
          setSummary(null);
          setMessage('');
        }}
      />
      <Button
        title={loading ? 'Loading…' : 'View badges'}
        onPress={() => void loadBadges()}
        disabled={loading}
      />
      <Text accessibilityLiveRegion="polite" style={styles.status}>
        {message}
      </Text>
      {progress && summary && (
        <View>
          <Text style={styles.description}>
            {progress.rate === null
              ? 'Survival rate unavailable'
              : progress.rate.toFixed(1) + '% survival'}
            {' · '}
            {summary.survived} of {summary.assessed} assessed trees survived
          </Text>
          {progress.badges.map((badge) => (
            <View key={badge.id} style={[styles.badge, badge.earned && styles.earned]}>
              <Text style={styles.badgeTitle}>
                {badge.icon} {badge.name}
              </Text>
              <Text style={styles.description}>{badge.earned ? 'Unlocked' : 'Locked'}</Text>
              <Text style={styles.description}>
                Requires {badge.minSurvived} surviving {badge.minSurvived === 1 ? 'tree' : 'trees'}{' '}
                and {badge.minRate}% survival.
              </Text>
              {!badge.earned && (
                <Text style={styles.description}>
                  {badge.remainingSurvivors > 0
                    ? badge.remainingSurvivors + ' more surviving trees needed.'
                    : 'Survival rate must reach ' + badge.minRate + '%.'}
                </Text>
              )}
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    width: '100%',
    backgroundColor: '#fff',
    borderRadius: 12,
    padding: 20,
    marginBottom: 20,
  },
  title: { fontSize: 18, fontWeight: '600', color: '#20552a', marginBottom: 8 },
  description: { color: '#374151', marginBottom: 6 },
  input: {
    borderWidth: 1,
    borderColor: '#767676',
    borderRadius: 8,
    padding: 12,
    marginVertical: 10,
    fontSize: 16,
  },
  status: { color: '#374151', marginVertical: 8 },
  badge: {
    borderWidth: 1,
    borderColor: '#9ca3af',
    borderRadius: 10,
    padding: 12,
    marginTop: 8,
    backgroundColor: '#f3f4f6',
  },
  earned: { borderColor: '#26733a', backgroundColor: '#e7f5e9' },
  badgeTitle: { fontSize: 16, fontWeight: '600', color: '#173d20', marginBottom: 4 },
});
