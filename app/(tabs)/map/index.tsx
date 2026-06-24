import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Modal,
  Pressable,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Colors } from '@/constants/Colors';
import { Fonts } from '@/constants/Typography';
import { BAMAKO_CENTER } from '@/constants/Quartiers';
import { supabase } from '@/lib/supabase';
import { withTimeout } from '@/lib/with-timeout';
import { useAppStore } from '@/store/useAppStore';
import { LoadingState } from '@/components/loading-state';
import { ErrorState } from '@/components/error-state';
import OsmMap from '@/components/osm-map';
import type { SosSignal, CommunityKnowledge, FloodEvent } from '@/store/types';

// Layer configuration
const LAYER_COLORS: Record<string, string> = {
  savoir: '#1f79eb',
  signalements: '#e53935',
  evenements: '#7B1FA2',
};

type LayerKey = 'savoir' | 'signalements' | 'evenements';

interface MapPin {
  id: string;
  latitude: number;
  longitude: number;
  color: string;
  icon: string;
  layer: LayerKey;
  size?: number;
  data: CommunityKnowledge | SosSignal | FloodEvent;
}

// Niveau d'eau labels
const NIVEAU_EAU_LABELS: Record<number, string> = {
  1: 'Cheville',
  2: 'Mi-jambe',
  3: 'Genoux',
  4: 'Hanche',
  5: 'Premiere marche',
  6: 'Berge',
};

export default function MapScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const addMessage = useAppStore((s) => s.addMessage);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Layer visibility toggles — all active by default
  const [activeLayers, setActiveLayers] = useState<Set<LayerKey>>(
    new Set(['savoir', 'signalements', 'evenements'])
  );

  // Data stores
  const [knowledgeData, setKnowledgeData] = useState<CommunityKnowledge[]>([]);
  const [sosData, setSosData] = useState<SosSignal[]>([]);
  const [floodData, setFloodData] = useState<FloodEvent[]>([]);

  // Selected pin for bottom sheet
  const [selectedPin, setSelectedPin] = useState<MapPin | null>(null);

  // Fetch all data from Supabase
  const fetchData = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      // Fetch community knowledge and SOS signals (required)
      const [knowledgeRes, sosRes] = await withTimeout(
        Promise.all([
          supabase
            .from('community_knowledge')
            .select('*')
            .eq('validated', true)
            .not('geo_lat', 'is', null),
          supabase
            .from('sos_signals')
            .select('*')
            .eq('type', 'inondation')
            .order('created_at', { ascending: false }),
        ]),
        15000,
        'Le chargement des données de la carte prend trop de temps. Vérifiez votre connexion et réessayez.'
      );

      if (knowledgeRes.error) {
        throw new Error(knowledgeRes.error.message || 'Erreur community_knowledge');
      }
      if (sosRes.error) {
        throw new Error(sosRes.error.message || 'Erreur sos_signals');
      }

      setKnowledgeData(Array.isArray(knowledgeRes.data) ? knowledgeRes.data : []);
      setSosData(Array.isArray(sosRes.data) ? sosRes.data : []);

      // Fetch flood_events separately (optional — don't crash if unavailable)
      try {
        const floodRes = await supabase
          .from('flood_events')
          .select('*')
          .order('event_date', { ascending: false })
          .limit(50);

        if (!floodRes.error && Array.isArray(floodRes.data)) {
          setFloodData(floodRes.data);
        } else {
          setFloodData([]);
        }
      } catch {
        // flood_events table may not exist or be inaccessible — gracefully degrade
        setFloodData([]);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erreur inconnue';
      setError(`Impossible de charger les donnees : ${message}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Realtime subscription for sos_signals
  useEffect(() => {
    let channel: ReturnType<typeof supabase.channel> | null = null;

    try {
      channel = supabase
        .channel('sos_signals_realtime')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'sos_signals', filter: 'type=eq.inondation' },
          (payload) => {
            try {
              if (payload.eventType === 'INSERT' && payload.new) {
                setSosData((prev) => [payload.new as SosSignal, ...prev]);
              } else if (payload.eventType === 'UPDATE' && payload.new) {
                const updated = payload.new as SosSignal;
                setSosData((prev) =>
                  prev.map((s) => (s.id === updated.id ? updated : s))
                );
              } else if (payload.eventType === 'DELETE' && payload.old?.id) {
                setSosData((prev) => prev.filter((s) => s.id !== payload.old.id));
              }
            } catch {
              // Silently ignore malformed realtime payloads
            }
          }
        )
        .subscribe();
    } catch {
      // Realtime subscription failed — non-critical, data still loads via fetch
    }

    return () => {
      if (channel) {
        try {
          supabase.removeChannel(channel);
        } catch {
          // Cleanup failure — non-critical
        }
      }
    };
  }, []);

  // Build pins from data with defensive null checks
  const allPins = useMemo((): MapPin[] => {
    const pins: MapPin[] = [];

    // Calque 1 — Savoir local
    if (Array.isArray(knowledgeData)) {
      knowledgeData.forEach((k) => {
        if (!k || !k.id) return;
        const lat = k.geo_lat ?? k.latitude;
        const lon = k.geo_lon ?? k.longitude;
        if (lat == null || lon == null || typeof lat !== 'number' || typeof lon !== 'number') return;

        let icon = 'bulb';
        let color = LAYER_COLORS.savoir;

        if (k.categorie === 'signe_precurseur') {
          icon = 'eye';
        } else if (k.categorie === 'zone_risque') {
          icon = 'alert-circle';
          color = '#F57C00'; // orange for danger
        } else if (k.type === 'observation' || k.categorie === 'observation') {
          icon = 'person';
        } else if (k.categorie === 'memoire' || k.categorie === 'memoire_instrumentale') {
          icon = 'book';
        }

        pins.push({
          id: `k_${k.id}`,
          latitude: lat,
          longitude: lon,
          color,
          icon,
          layer: 'savoir',
          data: k,
        });
      });
    }

    // Calque 2 — Signalements inondation
    if (Array.isArray(sosData)) {
      sosData.forEach((s) => {
        if (!s || !s.id) return;
        if (s.latitude == null || s.longitude == null) return;
        if (typeof s.latitude !== 'number' || typeof s.longitude !== 'number') return;

        pins.push({
          id: `s_${s.id}`,
          latitude: s.latitude,
          longitude: s.longitude,
          color: LAYER_COLORS.signalements,
          icon: 'warning',
          layer: 'signalements',
          data: s,
        });
      });
    }

    // Calque 3 — Evenements IA (only if data exists)
    if (Array.isArray(floodData)) {
      floodData.forEach((f) => {
        if (!f || !f.id) return;
        if (f.latitude == null || f.longitude == null) return;
        if (typeof f.latitude !== 'number' || typeof f.longitude !== 'number') return;

        // Size based on severity
        const severity = typeof f.flood_severity === 'number' ? f.flood_severity : 0;
        const size = severity > 0.7 ? 34 : severity > 0.4 ? 28 : 24;

        pins.push({
          id: `f_${f.id}`,
          latitude: f.latitude,
          longitude: f.longitude,
          color: LAYER_COLORS.evenements,
          icon: 'flash',
          layer: 'evenements',
          size,
          data: f,
        });
      });
    }

    return pins;
  }, [knowledgeData, sosData, floodData]);

  // Filter pins by active layers
  const visiblePins = useMemo(() => {
    return allPins.filter((pin) => activeLayers.has(pin.layer));
  }, [allPins, activeLayers]);

  // OsmMap-compatible pin format
  const osmPins = useMemo(() => {
    return visiblePins.map((pin) => ({
      id: pin.id,
      latitude: pin.latitude,
      longitude: pin.longitude,
      color: pin.color,
      icon: pin.icon,
      layer: pin.layer,
      size: pin.size,
    }));
  }, [visiblePins]);

  const toggleLayer = useCallback((layer: LayerKey) => {
    setActiveLayers((prev) => {
      const next = new Set(prev);
      if (next.has(layer)) {
        next.delete(layer);
      } else {
        next.add(layer);
      }
      return next;
    });
  }, []);

  const handlePinPress = useCallback(
    (pinId: string) => {
      const pin = allPins.find((p) => p.id === pinId);
      if (pin) {
        setSelectedPin(pin);
      }
    },
    [allPins]
  );

  const handleAskAminata = useCallback(
    (titre: string) => {
      setSelectedPin(null);
      const question = `Dis-moi en plus sur : ${titre}`;
      try {
        addMessage({
          id: `pre_${Date.now()}`,
          role: 'user',
          content: question,
          timestamp: new Date().toISOString(),
        });
        router.push('/(tabs)/orientation');
      } catch {
        // Navigation or store error — non-critical
      }
    },
    [router, addMessage]
  );

  // Determine if clustering should be enabled
  const enableClustering = visiblePins.length > 20;

  if (loading) return <LoadingState message="Chargement de la carte..." />;
  if (error) return <ErrorState message={error} onRetry={fetchData} />;

  return (
    <View style={styles.container}>
      {/* Map */}
      <View style={styles.mapWrapper}>
        <OsmMap
          pins={osmPins}
          center={{ latitude: BAMAKO_CENTER.latitude, longitude: BAMAKO_CENTER.longitude }}
          zoom={12}
          onPinPress={handlePinPress}
          enableClustering={enableClustering}
        />

        {/* Layer toggles overlay — top of map */}
        <View style={[styles.toggleOverlay, { top: insets.top + 12 }]}>
          <LayerToggle
            label="Savoir local"
            color={LAYER_COLORS.savoir}
            icon="eye-outline"
            active={activeLayers.has('savoir')}
            onPress={() => toggleLayer('savoir')}
            count={knowledgeData.length}
          />
          <LayerToggle
            label="Signalements"
            color={LAYER_COLORS.signalements}
            icon="warning-outline"
            active={activeLayers.has('signalements')}
            onPress={() => toggleLayer('signalements')}
            count={sosData.length}
          />
          {floodData.length > 0 && (
            <LayerToggle
              label="IA"
              color={LAYER_COLORS.evenements}
              icon="flash-outline"
              active={activeLayers.has('evenements')}
              onPress={() => toggleLayer('evenements')}
              count={floodData.length}
            />
          )}
        </View>

        {/* Pin count indicator */}
        <View style={styles.pinCount}>
          <Ionicons name="location" size={14} color={Colors.primary} />
          <Text style={styles.pinCountText}>{visiblePins.length} points</Text>
        </View>

        {/* Legend bar at bottom */}
        <View style={styles.legendBar}>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: LAYER_COLORS.savoir }]} />
            <Text style={styles.legendText}>Savoir local</Text>
          </View>
          <View style={styles.legendDivider} />
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: LAYER_COLORS.signalements }]} />
            <Text style={styles.legendText}>Signalement citoyen</Text>
          </View>
          {floodData.length > 0 && (
            <>
              <View style={styles.legendDivider} />
              <View style={styles.legendItem}>
                <View style={[styles.legendDot, { backgroundColor: LAYER_COLORS.evenements }]} />
                <Text style={styles.legendText}>Historique IA</Text>
              </View>
            </>
          )}
        </View>
      </View>

      {/* Bottom sheet modal for pin details */}
      <Modal visible={!!selectedPin} transparent animationType="slide">
        <Pressable style={styles.modalOverlay} onPress={() => setSelectedPin(null)}>
          <View
            style={[styles.bottomSheet, { paddingBottom: insets.bottom + 16 }]}
            onStartShouldSetResponder={() => true}
          >
            <View style={styles.sheetHandle} />
            {selectedPin && (
              <PinDetail
                pin={selectedPin}
                onClose={() => setSelectedPin(null)}
                onAskAminata={handleAskAminata}
              />
            )}
          </View>
        </Pressable>
      </Modal>
    </View>
  );
}

// Layer toggle button component
function LayerToggle({
  label,
  color,
  icon,
  active,
  onPress,
  count,
}: {
  label: string;
  color: string;
  icon: string;
  active: boolean;
  onPress: () => void;
  count: number;
}) {
  return (
    <TouchableOpacity
      style={[
        styles.toggleBtn,
        active && { backgroundColor: color, borderColor: color },
      ]}
      onPress={onPress}
      activeOpacity={0.7}
    >
      <Ionicons
        name={icon as keyof typeof Ionicons.glyphMap}
        size={14}
        color={active ? '#fff' : color}
      />
      <Text
        style={[
          styles.toggleLabel,
          active && { color: '#fff' },
          !active && { color },
        ]}
      >
        {label}
      </Text>
      <View style={[styles.toggleBadge, active ? { backgroundColor: 'rgba(255,255,255,0.3)' } : { backgroundColor: `${color}18` }]}>
        <Text style={[styles.toggleBadgeText, active ? { color: '#fff' } : { color }]}>
          {count}
        </Text>
      </View>
    </TouchableOpacity>
  );
}

// Pin detail bottom sheet content
function PinDetail({
  pin,
  onClose,
  onAskAminata,
}: {
  pin: MapPin;
  onClose: () => void;
  onAskAminata: (titre: string) => void;
}) {
  const renderContent = () => {
    switch (pin.layer) {
      case 'savoir': {
        const k = pin.data as CommunityKnowledge;
        if (!k) return null;

        const rawText = k.contenu ?? k.description ?? '';
        const truncatedContent = rawText.length > 150
          ? rawText.substring(0, 150) + '...'
          : rawText || null;

        return (
          <View style={detailStyles.content}>
            <View style={detailStyles.headerRow}>
              <View style={[detailStyles.layerIndicator, { backgroundColor: LAYER_COLORS.savoir }]} />
              <Text style={detailStyles.layerLabel}>Savoir local</Text>
            </View>
            <Text style={detailStyles.title} selectable>{k.titre ?? 'Sans titre'}</Text>
            {truncatedContent ? (
              <Text style={detailStyles.description} selectable>{truncatedContent}</Text>
            ) : null}
            <View style={detailStyles.metaGrid}>
              {k.porteur ? (
                <View style={detailStyles.metaItem}>
                  <Ionicons name="person-outline" size={14} color={Colors.textSecondary} />
                  <Text style={detailStyles.metaText}>{k.porteur}</Text>
                </View>
              ) : null}
              {k.source_type ? (
                <View style={detailStyles.metaItem}>
                  <Ionicons name="document-text-outline" size={14} color={Colors.textSecondary} />
                  <Text style={detailStyles.metaText}>
                    {k.source_type === 'entretien_terrain' ? 'Entretien terrain'
                      : k.source_type === 'signalement_citoyen' ? 'Signalement citoyen'
                      : k.source_type === 'editorial' ? 'Editorial'
                      : k.source_type}
                  </Text>
                </View>
              ) : null}
              {k.quartier ? (
                <View style={detailStyles.metaItem}>
                  <Ionicons name="location-outline" size={14} color={Colors.textSecondary} />
                  <Text style={detailStyles.metaText}>{k.quartier}</Text>
                </View>
              ) : null}
            </View>

            {/* Bouton "Demander à Aminata" */}
            <TouchableOpacity
              style={detailStyles.aminataBtn}
              onPress={() => onAskAminata(k.titre ?? 'ce savoir')}
              activeOpacity={0.8}
            >
              <Ionicons name="chatbubbles-outline" size={16} color="#fff" />
              <Text style={detailStyles.aminataBtnText}>Demander a Aminata</Text>
            </TouchableOpacity>
          </View>
        );
      }

      case 'signalements': {
        const s = pin.data as SosSignal;
        if (!s) return null;

        const niveauLabel = s.niveau_eau_estime != null
          ? NIVEAU_EAU_LABELS[s.niveau_eau_estime] ?? `${s.niveau_eau_estime}`
          : null;

        return (
          <View style={detailStyles.content}>
            <View style={detailStyles.headerRow}>
              <View style={[detailStyles.layerIndicator, { backgroundColor: LAYER_COLORS.signalements }]} />
              <Text style={detailStyles.layerLabel}>Signalement citoyen</Text>
              {s.priorite ? <PriorityBadgeInline priorite={s.priorite} /> : null}
            </View>
            {s.quartier ? <Text style={detailStyles.title} selectable>{s.quartier}</Text> : null}
            {s.description ? (
              <Text style={detailStyles.description} selectable>{s.description}</Text>
            ) : null}
            <View style={detailStyles.metaGrid}>
              {niveauLabel ? (
                <View style={detailStyles.metaItem}>
                  <Ionicons name="water-outline" size={14} color={Colors.primary} />
                  <Text style={detailStyles.metaText}>Niveau : {niveauLabel}</Text>
                </View>
              ) : null}
              {s.created_at ? (
                <View style={detailStyles.metaItem}>
                  <Ionicons name="time-outline" size={14} color={Colors.textSecondary} />
                  <Text style={detailStyles.metaText}>
                    {formatDateFr(s.created_at)}
                  </Text>
                </View>
              ) : null}
              {s.priorite ? (
                <View style={detailStyles.metaItem}>
                  <Ionicons name="flag-outline" size={14} color={Colors.textSecondary} />
                  <Text style={detailStyles.metaText}>
                    Priorite : {s.priorite.charAt(0).toUpperCase() + s.priorite.slice(1)}
                  </Text>
                </View>
              ) : null}
            </View>
          </View>
        );
      }

      case 'evenements': {
        const f = pin.data as FloodEvent;
        if (!f) return null;

        const severityPercent = typeof f.flood_severity === 'number'
          ? Math.round(f.flood_severity * 100)
          : null;

        return (
          <View style={detailStyles.content}>
            <View style={detailStyles.headerRow}>
              <View style={[detailStyles.layerIndicator, { backgroundColor: LAYER_COLORS.evenements }]} />
              <Text style={detailStyles.layerLabel}>Evenement IA</Text>
            </View>
            {f.commune ? <Text style={detailStyles.title} selectable>{f.commune}</Text> : null}
            <View style={detailStyles.metaGrid}>
              {severityPercent != null && (
                <View style={detailStyles.metaItem}>
                  <Ionicons name="speedometer-outline" size={14} color={LAYER_COLORS.evenements} />
                  <Text style={detailStyles.metaText}>Severite : {severityPercent}%</Text>
                </View>
              )}
              {f.event_date ? (
                <View style={detailStyles.metaItem}>
                  <Ionicons name="calendar-outline" size={14} color={Colors.textSecondary} />
                  <Text style={detailStyles.metaText}>
                    {formatDateFr(f.event_date)}
                  </Text>
                </View>
              ) : null}
              {f.data_source ? (
                <View style={detailStyles.metaItem}>
                  <Ionicons name="server-outline" size={14} color={Colors.textSecondary} />
                  <Text style={detailStyles.metaText}>Source : {f.data_source}</Text>
                </View>
              ) : null}
              {typeof f.precipitation_mm === 'number' && (
                <View style={detailStyles.metaItem}>
                  <Ionicons name="rainy-outline" size={14} color={Colors.textSecondary} />
                  <Text style={detailStyles.metaText}>Precip. : {f.precipitation_mm} mm</Text>
                </View>
              )}
            </View>

            {/* Severity bar */}
            {severityPercent != null && (
              <View style={detailStyles.severityBarContainer}>
                <View style={detailStyles.severityBarBg}>
                  <View
                    style={[
                      detailStyles.severityBarFill,
                      {
                        width: `${Math.min(severityPercent, 100)}%`,
                        backgroundColor:
                          severityPercent > 70 ? LAYER_COLORS.signalements
                          : severityPercent > 40 ? '#F57C00'
                          : LAYER_COLORS.evenements,
                      },
                    ]}
                  />
                </View>
                <Text style={detailStyles.severityLabel}>
                  {severityPercent > 70 ? 'Elevee' : severityPercent > 40 ? 'Moderee' : 'Faible'}
                </Text>
              </View>
            )}
          </View>
        );
      }

      default:
        return null;
    }
  };

  return (
    <View>
      <TouchableOpacity style={detailStyles.closeBtn} onPress={onClose} activeOpacity={0.7}>
        <Ionicons name="close-circle" size={28} color={Colors.textTertiary} />
      </TouchableOpacity>
      {renderContent()}
    </View>
  );
}

// Safe date formatting helper
function formatDateFr(dateStr: string): string {
  try {
    return new Date(dateStr).toLocaleDateString('fr-FR', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return dateStr;
  }
}

// Inline priority badge
function PriorityBadgeInline({ priorite }: { priorite: string }) {
  const colorMap: Record<string, string> = {
    critique: Colors.critical,
    haute: '#E63946',
    moyenne: Colors.alert,
    faible: Colors.success,
  };
  const color = colorMap[priorite] ?? Colors.textSecondary;

  return (
    <View style={[detailStyles.priorityBadge, { backgroundColor: `${color}18` }]}>
      <View style={[detailStyles.priorityDot, { backgroundColor: color }]} />
      <Text style={[detailStyles.priorityText, { color }]}>
        {priorite.charAt(0).toUpperCase() + priorite.slice(1)}
      </Text>
    </View>
  );
}

const detailStyles = StyleSheet.create({
  content: { gap: 12, paddingTop: 8 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  layerIndicator: { width: 10, height: 10, borderRadius: 5 },
  layerLabel: { fontFamily: Fonts.semiBold, fontSize: 11, color: Colors.textSecondary, textTransform: 'uppercase', letterSpacing: 0.5 },
  title: { fontFamily: Fonts.bold, fontSize: 17, color: Colors.text, lineHeight: 22 },
  description: { fontFamily: Fonts.regular, fontSize: 14, color: Colors.text, lineHeight: 21, opacity: 0.85 },
  metaGrid: { gap: 8 },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  metaText: { fontFamily: Fonts.regular, fontSize: 13, color: Colors.textSecondary, flex: 1 },
  aminataBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: Colors.primary,
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 12,
    marginTop: 4,
  },
  aminataBtnText: { fontFamily: Fonts.semiBold, fontSize: 14, color: '#fff' },
  closeBtn: { position: 'absolute', top: -4, right: -4, zIndex: 10, padding: 4 },
  priorityBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
    marginLeft: 'auto',
  },
  priorityDot: { width: 6, height: 6, borderRadius: 3 },
  priorityText: { fontFamily: Fonts.semiBold, fontSize: 11 },
  severityBarContainer: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4 },
  severityBarBg: { flex: 1, height: 6, backgroundColor: Colors.border, borderRadius: 3, overflow: 'hidden' },
  severityBarFill: { height: '100%', borderRadius: 3 },
  severityLabel: { fontFamily: Fonts.medium, fontSize: 11, color: Colors.textSecondary, width: 60 },
});

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  mapWrapper: {
    flex: 1,
  },
  // Toggle overlay
  toggleOverlay: {
    position: 'absolute',
    left: 12,
    right: 12,
    flexDirection: 'row',
    gap: 6,
    zIndex: 10,
  },
  toggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.95)',
    borderWidth: 1.5,
    borderColor: Colors.border,
    boxShadow: '0 2px 8px rgba(0,0,0,0.1)',
    ...Platform.select({ android: { elevation: 3 } as object, default: {} }),
  },
  toggleLabel: {
    fontFamily: Fonts.semiBold,
    fontSize: 11,
  },
  toggleBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 8,
    minWidth: 20,
    alignItems: 'center',
  },
  toggleBadgeText: {
    fontFamily: Fonts.bold,
    fontSize: 10,
    fontVariant: ['tabular-nums'],
  },
  // Pin count
  pinCount: {
    position: 'absolute',
    bottom: 44,
    left: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255,255,255,0.95)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
    boxShadow: '0 2px 6px rgba(0,0,0,0.12)',
    ...Platform.select({ android: { elevation: 2 } as object, default: {} }),
  },
  pinCountText: {
    fontFamily: Fonts.medium,
    fontSize: 12,
    color: Colors.text,
    fontVariant: ['tabular-nums'],
  },
  // Legend bar
  legendBar: {
    position: 'absolute',
    bottom: 8,
    left: 12,
    right: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: 'rgba(255,255,255,0.92)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 14,
    boxShadow: '0 2px 8px rgba(0,0,0,0.08)',
    ...Platform.select({ android: { elevation: 2 } as object, default: {} }),
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  legendText: {
    fontFamily: Fonts.medium,
    fontSize: 10,
    color: Colors.textSecondary,
  },
  legendDivider: {
    width: 1,
    height: 12,
    backgroundColor: Colors.border,
  },
  // Modal
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  bottomSheet: {
    backgroundColor: Colors.white,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    paddingTop: 14,
    minHeight: 220,
    boxShadow: '0 -4px 20px rgba(0,0,0,0.12)',
    ...Platform.select({ android: { elevation: 8 } as object, default: {} }),
  },
  sheetHandle: {
    width: 36,
    height: 4,
    backgroundColor: Colors.border,
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 14,
  },
});
