import { FocusScope, Pressable, ScrollView, Text, View } from '@ps5-react/core';
import { useState } from 'react';
import { canCancel, canRetry, isFinished, type QueueJob } from '../domain/queue.ts';
import { useJobs, useServices } from '../services.ts';
import { jobFraction, jobText } from '../ui/job-text.ts';
import { color, contentHeight, contentWidth, screen, type } from '../ui/theme.ts';
import {
  ConfirmDialog,
  Hints,
  Notice,
  ProgressBar,
  useFocused,
  type Hint,
} from '../ui/widgets.tsx';

function JobRow(props: {
  job: QueueJob;
  first: boolean;
  onFocus: () => void;
  onPress: () => void;
}) {
  const { job } = props;
  const [focused, focusProps] = useFocused();
  const fraction = jobFraction(job);
  const tone = job.state === 'failed' ? color.rust : job.state === 'completed' ? color.green : null;
  return (
    <Pressable
      autoFocus={props.first}
      onFocus={() => {
        focusProps.onFocus();
        props.onFocus();
      }}
      onBlur={focusProps.onBlur}
      onPress={props.onPress}
      style={{
        width: contentWidth,
        minHeight: 128,
        paddingHorizontal: 32,
        paddingVertical: 20,
        gap: 10,
        justifyContent: 'center',
        borderRadius: 6,
        borderWidth: 6,
        borderColor: focused ? color.brass : color.steel,
        backgroundColor: color.steel,
      }}
    >
      <Text numberOfLines={1} style={type.title}>
        {job.title}
      </Text>
      <Text numberOfLines={2} style={[type.small, tone === null ? null : { color: tone }]}>
        {jobText(job)}
      </Text>
      {fraction === null ? null : <ProgressBar width={contentWidth - 76} fraction={fraction} />}
    </Pressable>
  );
}

export function QueueScreen() {
  const { queue } = useServices();
  const jobs = useJobs();
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<QueueJob | null>(null);
  const focused = jobs.find((job) => job.id === focusedId) ?? null;

  const press = (job: QueueJob) => {
    if (canCancel(job)) setCancelling(job);
    else if (canRetry(job)) queue.retry(job.id);
  };

  const hints: Hint[] = [];
  if (focused && canCancel(focused)) hints.push(['cross', 'Cancelar']);
  if (focused && canRetry(focused)) hints.push(['cross', 'Reintentar']);
  if (focused && isFinished(focused)) hints.push(['square', 'Quitar de la lista']);
  hints.push(['L1', 'Sección anterior'], ['R1', 'Sección siguiente']);

  return (
    <FocusScope
      onAction={(action) => {
        if (action !== 'square' || !focused || !isFinished(focused)) return false;
        queue.remove(focused.id);
        return true;
      }}
    >
      <View
        style={{
          position: 'absolute',
          left: screen.margin,
          top: screen.header,
          width: contentWidth,
          height: contentHeight,
        }}
      >
        {jobs.length === 0 ? (
          <Notice
            style={{ marginTop: 40 }}
            title="No hay descargas"
            message="Elige un juego en el catálogo y pulsa Descargar e instalar."
          />
        ) : (
          <ScrollView style={{ width: contentWidth, height: contentHeight }}>
            <View style={{ gap: 16 }}>
              {jobs.map((job, index) => (
                <JobRow
                  key={job.id}
                  job={job}
                  first={index === 0}
                  onFocus={() => setFocusedId(job.id)}
                  onPress={() => press(job)}
                />
              ))}
            </View>
          </ScrollView>
        )}
      </View>
      <Hints hints={hints} />
      {cancelling === null ? null : (
        <ConfirmDialog
          title={`¿Cancelar ${cancelling.title}?`}
          message="Se borrará lo que ya se ha descargado."
          confirmLabel="Cancelar descarga"
          keepLabel="Seguir descargando"
          onConfirm={() => queue.cancel(cancelling.id)}
          onClose={() => setCancelling(null)}
        />
      )}
    </FocusScope>
  );
}
