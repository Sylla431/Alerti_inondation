import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Modal,
  Pressable,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors } from '@/constants/Colors';
import { Fonts } from '@/constants/Typography';
import { QUARTIERS, BAMAKO_CENTER } from '@/constants/Quartiers';
import { supabase } from '@/lib/supabase';
import { useAppStore } from '@/store/useAppStore';
import { LoadingState } from '@/components/loading-state';
import { ErrorState } from '@/components/error-state';
import { PriorityBadge } from '@/components/priority-badge';
import type { SosSignal, CommunityKnowledge, Sensor, QuartierSynthesis } from '@/store/types';

type LayerType = 'community_knowledge' | 'sos_signals' | 'sensors';

interface MapPin {
  id: string;
  latitude: number;
  longitude: number;
  layer: LayerType;
  data: SosSignal | CommunityKnowledge | Sensor;
}

export default function MapScreen() {
  const insets = useSafeAreaInsets();
  const savedQuartier = useAppStore((s) => s.preferences.selectedQuartier ?? null);
  const setPreferences = useAppStore((s) => s.setPreferences);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedQuartier, setSelectedQuartier] = useState<string | null>(savedQuartier);
  const [activeLayers, setActiveLayers] = useState<Set<LayerType>>(
    new Set(['community_knowledge', 'sos_signals', 'sensors'])
  );
  const [pins, setPins] = useState<MapPin[]>([]);
  const [selectedPin, setSelectedPin] = useState<MapPin | null>(null);
  const [synthesis, setSynthesis] = useState<QuartierSynthesis[]>([]);

  const fetchData = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      const [sosRes, knowledgeRes, sensorsRes, synthRes] = await Promise.all([
        supabase.from('sos_signals').select('*').order('created_at', { ascending: false }),
        supabase.from('community_knowledge').select('*'),
        supabase.from('sensors').select('*'),
        supabase.from('quartier_synthesis').select('*'),
      ]);

      const allPins: MapPin[] = [];

      if (sosRes.data) {
        sosRes.data.forEach((s: SosSignal) => {
          if (s.latitude && s.longitude) {
            allPins.push({ id: s.id, latitude: s.latitude, longitude: s.longitude, layer: 'sos_signals', data: s });
          }
        });
      }

      if (knowledgeRes.data) {
        knowledgeRes.data.forEach((k: CommunityKnowledge) => {
          if (k.latitude && k.longitude) {
            allPins.push({ id: k.id, latitude: k.latitude, longitude: k.longitude, layer: 'community_knowledge', data: k });
          }
        });
      }

      if (sensorsRes.data) {
        sensorsRes.data.forEach((s: Sensor) => {
          if (s.latitude && s.longitude) {
            allPins.push({ id: s.id, latitude: s.latitude, longitude: s.longitude, layer: 'sensors', data: s });
          }
        });
      }

      setPins(allPins);
      if (synthRes.data) setSynthesis(synthRes.data);
    } catch {
      setError('Impossible de charger les donnees de la carte');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const filteredPins = useMemo(() => {
    return pins.filter((pin) => {
      if (!activeLayers.has(pin.layer)) return false;
      if (selectedQuartier) {
        const data = pin.data as { quartier?: string | null };
        if (data.quartier && data.quartier !== selectedQuartier) return false;
      }
      return true;
    });
  }, [pins, activeLayers, selectedQuartier]);

  const currentSynthesis = useMemo(() => {
    if (selectedQuartier) {
      return synthesis.find((s) => s.quartier === selectedQuartier);
    }
    return null;
  }, [synthesis, selectedQuartier]);

  const handleSelectQuartier = useCallback((quartier: string | null) => {
    setSelectedQuartier(quartier);
    setPreferences({ selectedQuartier: quartier ?? undefined });
  }, [setPreferences]);

  const toggleLayer = useCallback((layer: LayerType) => {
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

  const getPinColor = useCallback((pin: MapPin) => {
    switch (pin.layer) {
      case 'sos_signals': {
        const sos = pin.data as SosSignal;
        return sos.priorite === 'critique' || sos.priorite === 'haute'
          ? Colors.critical
          : Colors.alert;
      }
      case 'community_knowledge':
        return Colors.pinKnowledge;
      case 'sensors':
        return Colors.pinSensor;
      default:
        return Colors.primary;
    }
  }, []);

  const getPinIcon = useCallback((pin: MapPin): keyof typeof Ionicons.glyphMap => {
    switch (pin.layer) {
      case 'sos_signals':
        return 'warning';
      case 'community_knowledge':
        return 'bulb';
      case 'sensors':
        return 'hardware-chip';
      default:
        return 'location';
    }
  }, []);

  if (loading) return <LoadingState message="Chargement de la carte..." />;
  if (error) return <ErrorState message={error} onRetry={fetchData} />;

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Alert{"'"}i Carte</Text>
        <Text style={styles.headerSubtitle}>Bamako</Text>
      </View>

      {/* Synthesis banner */}
      {currentSynthesis && (
        <View style={styles.synthesisBanner}>
          <View style={styles.synthesisItem}>
            <Text style={styles.synthesisValue}>{currentSynthesis.nb_signalements}</Text>
            <Text style={styles.synthesisLabel}>Signalements</Text>
          </View>
          <View style={styles.synthesisDivider} />
          <View style={styles.synthesisItem}>
            <Text style={styles.synthesisValue}>{Math.round(currentSynthesis.niveau_eau_moyen)}cm</Text>
            <Text style={styles.synthesisLabel}>Niv. moyen</Text>
          </View>
          <View style={styles.synthesisDivider} />
          <View style={styles.synthesisItem}>
            <Text style={styles.synthesisValue}>{currentSynthesis.nb_savoirs}</Text>
            <Text style={styles.synthesisLabel}>Savoirs</Text>
          </View>
        </View>
      )}

      {/* Quartier selector */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0 }}
        contentContainerStyle={styles.quartierRow}
      >
        <TouchableOpacity
          style={[styles.quartierChip, !selectedQuartier && styles.quartierChipActive]}
          onPress={() => handleSelectQuartier(null)}
          activeOpacity={0.7}
        >
          <Text style={[styles.quartierChipText, !selectedQuartier && styles.quartierChipTextActive]}>Tous</Text>
        </TouchableOpacity>
        {QUARTIERS.map((q) => (
          <TouchableOpacity
            key={q}
            style={[styles.quartierChip, selectedQuartier === q && styles.quartierChipActive]}
            onPress={() => handleSelectQuartier(selectedQuartier === q ? null : q)}
            activeOpacity={0.7}
          >
            <Text style={[styles.quartierChipText, selectedQuartier === q && styles.quartierChipTextActive]}>
              {q}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {/* Layer toggles */}
      <View style={styles.layerRow}>
        <TouchableOpacity
          style={[styles.layerToggle, activeLayers.has('sos_signals') && styles.layerToggleActive]}
          onPress={() => toggleLayer('sos_signals')}
          activeOpacity={0.7}
        >
          <Ionicons name="warning" size={14} color={activeLayers.has('sos_signals') ? Colors.alert : Colors.textTertiary} />
          <Text style={[styles.layerText, activeLayers.has('sos_signals') && { color: Colors.alert }]}>SOS</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.layerToggle, activeLayers.has('community_knowledge') && styles.layerToggleActive]}
          onPress={() => toggleLayer('community_knowledge')}
          activeOpacity={0.7}
        >
          <Ionicons name="bulb" size={14} color={activeLayers.has('community_knowledge') ? Colors.primary : Colors.textTertiary} />
          <Text style={[styles.layerText, activeLayers.has('community_knowledge') && { color: Colors.primary }]}>Savoirs</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.layerToggle, activeLayers.has('sensors') && styles.layerToggleActive]}
          onPress={() => toggleLayer('sensors')}
          activeOpacity={0.7}
        >
          <Ionicons name="hardware-chip" size={14} color={activeLayers.has('sensors') ? Colors.success : Colors.textTertiary} />
          <Text style={[styles.layerText, activeLayers.has('sensors') && { color: Colors.success }]}>Capteurs</Text>
        </TouchableOpacity>
      </View>

      {/* Map visualization (web-compatible) */}
      <View style={styles.mapContainer}>
        <View style={styles.mapBackground}>
          {/* Grid lines for visual effect */}
          {Array.from({ length: 8 }).map((_, i) => (
            <View key={`h-${i}`} style={[styles.gridLine, styles.gridLineH, { top: `${(i + 1) * 11}%` }]} />
          ))}
          {Array.from({ length: 8 }).map((_, i) => (
            <View key={`v-${i}`} style={[styles.gridLine, styles.gridLineV, { left: `${(i + 1) * 11}%` }]} />
          ))}

          {/* Pins on map */}
          {filteredPins.map((pin) => {
            const x = ((pin.longitude - (BAMAKO_CENTER.longitude - 0.06)) / 0.12) * 100;
            const y = ((BAMAKO_CENTER.latitude + 0.06 - pin.latitude) / 0.12) * 100;
            const clampedX = Math.max(5, Math.min(95, x));
            const clampedY = Math.max(5, Math.min(95, y));

            return (
              <TouchableOpacity
                key={pin.id}
                style={[
                  styles.mapPin,
                  {
                    left: `${clampedX}%`,
                    top: `${clampedY}%`,
                    backgroundColor: getPinColor(pin),
                  },
                ]}
                onPress={() => setSelectedPin(pin)}
                activeOpacity={0.7}
              >
                <Ionicons name={getPinIcon(pin)} size={14} color={Colors.white} />
              </TouchableOpacity>
            );
          })}

          {/* Niger River representation */}
          <View style={styles.river} />
          <Text style={styles.riverLabel}>Niger</Text>
        </View>

        {/* Pin count indicator */}
        <View style={styles.pinCount}>
          <Ionicons name="location" size={14} color={Colors.primary} />
          <Text style={styles.pinCountText}>{filteredPins.length} points</Text>
        </View>
      </View>

      {/* Bottom sheet modal for pin details */}
      <Modal visible={!!selectedPin} transparent animationType="slide">
        <Pressable style={styles.modalOverlay} onPress={() => setSelectedPin(null)}>
          <View style={[styles.bottomSheet, { paddingBottom: insets.bottom + 16 }]}>
            <View style={styles.sheetHandle} />
            {selectedPin && <PinDetail pin={selectedPin} onClose={() => setSelectedPin(null)} />}
          </View>
        </Pressable>
      </Modal>
    </View>
  );
}

function PinDetail({ pin, onClose }: { pin: MapPin; onClose: () => void }) {
  const renderContent = () => {
    switch (pin.layer) {
      case 'sos_signals': {
        const sos = pin.data as SosSignal;
        return (
          <View style={detailStyles.content}>
            <View style={detailStyles.row}>
              <Ionicons name="warning" size={20} color={Colors.alert} />
              <Text style={detailStyles.title}>Signalement SOS</Text>
              <PriorityBadge priorite={sos.priorite} />
            </View>
            <Text style={detailStyles.type}>
              {sos.type === 'inondation' ? 'Inondation' :
               sos.type === 'glissement' ? 'Glissement de terrain' :
               sos.type === 'route_coupee' ? 'Route coupee' : 'Autre'}
            </Text>
            {sos.description && <Text style={detailStyles.description}>{sos.description}</Text>}
            {sos.signe_precurseur && (
              <View style={detailStyles.infoRow}>
                <Ionicons name="eye-outline" size={16} color={Colors.textSecondary} />
                <Text style={detailStyles.infoText}>Signe : {sos.signe_precurseur}</Text>
              </View>
            )}
            {sos.niveau_eau_estime !== null && (
              <View style={detailStyles.infoRow}>
                <Ionicons name="water-outline" size={16} color={Colors.primary} />
                <Text style={detailStyles.infoText}>Niveau d{"'"}eau : {sos.niveau_eau_estime} cm</Text>
              </View>
            )}
            {sos.quartier && (
              <View style={detailStyles.infoRow}>
                <Ionicons name="location-outline" size={16} color={Colors.textSecondary} />
                <Text style={detailStyles.infoText}>{sos.quartier}</Text>
              </View>
            )}
            <Text style={detailStyles.date}>
              {new Date(sos.created_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
            </Text>
          </View>
        );
      }
      case 'community_knowledge': {
        const k = pin.data as CommunityKnowledge;
        return (
          <View style={detailStyles.content}>
            <View style={detailStyles.row}>
              <Ionicons name="bulb" size={20} color={Colors.primary} />
              <Text style={detailStyles.title}>{k.titre}</Text>
            </View>
            <View style={detailStyles.typeBadge}>
              <Text style={detailStyles.typeBadgeText}>
                {k.type === 'savoir' ? 'Savoir' : k.type === 'observation' ? 'Observation' : k.type === 'pratique' ? 'Pratique' : 'Risque'}
              </Text>
            </View>
            {k.description && <Text style={detailStyles.description}>{k.description}</Text>}
            {k.quartier && (
              <View style={detailStyles.infoRow}>
                <Ionicons name="location-outline" size={16} color={Colors.textSecondary} />
                <Text style={detailStyles.infoText}>{k.quartier}</Text>
              </View>
            )}
            <Text style={detailStyles.date}>
              {new Date(k.created_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}
            </Text>
          </View>
        );
      }
      case 'sensors': {
        const s = pin.data as Sensor;
        return (
          <View style={detailStyles.content}>
            <View style={detailStyles.row}>
              <Ionicons name="hardware-chip" size={20} color={Colors.success} />
              <Text style={detailStyles.title}>{s.nom}</Text>
            </View>
            <View style={[detailStyles.statusBadge, { backgroundColor: s.statut === 'alerte' ? `${Colors.critical}18` : s.statut === 'actif' ? `${Colors.success}18` : `${Colors.textTertiary}18` }]}>
              <View style={[detailStyles.statusDot, { backgroundColor: s.statut === 'alerte' ? Colors.critical : s.statut === 'actif' ? Colors.success : Colors.textTertiary }]} />
              <Text style={[detailStyles.statusText, { color: s.statut === 'alerte' ? Colors.critical : s.statut === 'actif' ? Colors.success : Colors.textTertiary }]}>
                {s.statut === 'alerte' ? 'En alerte' : s.statut === 'actif' ? 'Actif' : 'Inactif'}
              </Text>
            </View>
            <View style={detailStyles.infoRow}>
              <Ionicons name="water-outline" size={16} color={Colors.primary} />
              <Text style={detailStyles.infoText}>Niveau d{"'"}eau : {s.niveau_eau} cm</Text>
            </View>
            {s.quartier && (
              <View style={detailStyles.infoRow}>
                <Ionicons name="location-outline" size={16} color={Colors.textSecondary} />
                <Text style={detailStyles.infoText}>{s.quartier}</Text>
              </View>
            )}
            <Text style={detailStyles.date}>
              Derniere lecture : {new Date(s.derniere_lecture).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}
            </Text>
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
        <Ionicons name="close" size={20} color={Colors.textSecondary} />
      </TouchableOpacity>
      {renderContent()}
    </View>
  );
}

const detailStyles = StyleSheet.create({
  content: { gap: 10, paddingTop: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontFamily: Fonts.semiBold, fontSize: 16, color: Colors.text, flex: 1 },
  type: { fontFamily: Fonts.medium, fontSize: 14, color: Colors.textSecondary },
  description: { fontFamily: Fonts.regular, fontSize: 14, color: Colors.text, lineHeight: 20 },
  infoRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  infoText: { fontFamily: Fonts.regular, fontSize: 13, color: Colors.textSecondary },
  date: { fontFamily: Fonts.regular, fontSize: 12, color: Colors.textTertiary, marginTop: 4 },
  typeBadge: { alignSelf: 'flex-start', backgroundColor: `${Colors.primary}14`, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 },
  typeBadgeText: { fontFamily: Fonts.medium, fontSize: 12, color: Colors.primary },
  statusBadge: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 },
  statusDot: { width: 6, height: 6, borderRadius: 3 },
  statusText: { fontFamily: Fonts.medium, fontSize: 12 },
  closeBtn: { position: 'absolute', top: 0, right: 0, padding: 4, zIndex: 10 },
});

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  header: {
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 8,
  },
  headerTitle: {
    fontFamily: Fonts.bold,
    fontSize: 24,
    color: Colors.text,
  },
  headerSubtitle: {
    fontFamily: Fonts.regular,
    fontSize: 13,
    color: Colors.textSecondary,
  },
  synthesisBanner: {
    flexDirection: 'row',
    marginHorizontal: 16,
    backgroundColor: Colors.white,
    borderRadius: 12,
    padding: 12,
    boxShadow: '0 2px 8px rgba(15, 25, 51, 0.06)',
    ...Platform.select({ android: { elevation: 2 } as object, default: {} }),
  },
  synthesisItem: {
    flex: 1,
    alignItems: 'center',
  },
  synthesisValue: {
    fontFamily: Fonts.bold,
    fontSize: 18,
    color: Colors.text,
    fontVariant: ['tabular-nums'],
  },
  synthesisLabel: {
    fontFamily: Fonts.regular,
    fontSize: 11,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  synthesisDivider: {
    width: 1,
    backgroundColor: Colors.border,
  },
  quartierRow: {
    paddingHorizontal: 16,
    gap: 6,
    paddingVertical: 10,
  },
  quartierChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: Colors.white,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  quartierChipActive: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  quartierChipText: {
    fontFamily: Fonts.medium,
    fontSize: 12,
    color: Colors.textSecondary,
  },
  quartierChipTextActive: {
    color: Colors.white,
  },
  layerRow: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    gap: 8,
    paddingBottom: 8,
  },
  layerToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: Colors.white,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  layerToggleActive: {
    borderColor: Colors.primaryLight,
    backgroundColor: `${Colors.primary}08`,
  },
  layerText: {
    fontFamily: Fonts.medium,
    fontSize: 11,
    color: Colors.textTertiary,
  },
  mapContainer: {
    flex: 1,
    margin: 16,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: Colors.white,
    boxShadow: '0 4px 14px rgba(15, 25, 51, 0.06)',
    ...Platform.select({ android: { elevation: 3 } as object, default: {} }),
  },
  mapBackground: {
    flex: 1,
    backgroundColor: '#EFF6FF',
    position: 'relative',
  },
  gridLine: {
    position: 'absolute',
    backgroundColor: '#DCE8F8',
  },
  gridLineH: {
    left: 0,
    right: 0,
    height: 1,
  },
  gridLineV: {
    top: 0,
    bottom: 0,
    width: 1,
  },
  river: {
    position: 'absolute',
    left: '10%',
    right: '5%',
    top: '45%',
    height: 18,
    backgroundColor: '#B3D4FC',
    borderRadius: 10,
    opacity: 0.6,
    transform: [{ rotate: '-5deg' }],
  },
  riverLabel: {
    position: 'absolute',
    left: '42%',
    top: '47%',
    fontFamily: Fonts.medium,
    fontSize: 10,
    color: '#5B9BDE',
    fontStyle: 'italic',
  },
  mapPin: {
    position: 'absolute',
    width: 28,
    height: 28,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: -14,
    marginTop: -14,
    borderWidth: 2,
    borderColor: Colors.white,
    boxShadow: '0 2px 6px rgba(0,0,0,0.2)',
  },
  pinCount: {
    position: 'absolute',
    bottom: 12,
    left: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: Colors.white,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
    boxShadow: '0 2px 6px rgba(0,0,0,0.1)',
  },
  pinCountText: {
    fontFamily: Fonts.medium,
    fontSize: 12,
    color: Colors.text,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.4)',
    justifyContent: 'flex-end',
  },
  bottomSheet: {
    backgroundColor: Colors.white,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    minHeight: 200,
  },
  sheetHandle: {
    width: 36,
    height: 4,
    backgroundColor: Colors.border,
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 12,
  },
});
