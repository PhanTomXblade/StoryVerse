import { useEffect, useState } from 'react';
import { Linking } from 'react-native';
import type { ProductAndroid, ProductSubscriptionAndroid, Purchase } from 'expo-iap';
import { AuthGate } from '../components/catalog';
import { Busy, Button, Heading, Notice, Page, Panel, Type } from '../components/ui';
import { message, useData } from '../hooks/useData';
import { api, type User } from '../services/api';
import { useAuth } from '../store/auth';

type Plan = { enabled: boolean; productId: string | null; creditPack: { id: string; credits: number } | null; accountId: string; freeTurns: number; premiumTurns: number };
type Status = { premium: boolean; expiry: string | null };

export default function Subscription() {
  const { user } = useAuth();
  const { data: plan, loading, error } = useData<Plan>(user ? '/subscriptions/plans' : null);
  const { data: status, reload } = useData<Status>(user ? '/subscriptions/status' : null);
  return <Page>
    <Heading back title="Subscription" />
    {!user ? <AuthGate detail="Sign in to manage your subscription." /> : <>
      {loading && <Busy />}
      {error && <Notice text={error} />}
      <Panel>
        <Type kind="title">{status?.premium ? 'StoryVerse Premium' : 'StoryVerse Free'}</Type>
        {plan && <Type kind="muted">{status?.premium ? plan.premiumTurns : plan.freeTurns} AI turns per day</Type>}
        {status?.expiry && <Type kind="muted">Current access through {new Date(status.expiry).toLocaleDateString()}.</Type>}
      </Panel>
      {plan?.enabled && (plan.productId || plan.creditPack) ? <Store plan={plan} reload={reload} active={Boolean(status?.premium)} />
        : plan && <Type kind="muted">Google Play plans are currently unavailable.</Type>}
    </>}
  </Page>;
}

function Store({ plan, reload, active }: { plan: Plan; reload: () => void; active: boolean }) {
  const { update } = useAuth();
  const [billing, setBilling] = useState<typeof import('expo-iap')>();
  const [product, setProduct] = useState<ProductSubscriptionAndroid>();
  const [pack, setPack] = useState<ProductAndroid>();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const id = plan.productId;
  const packId = plan.creditPack?.id;
  async function verify(purchase: Purchase) {
    if (!purchase.purchaseToken) return;
    if (purchase.productId === id) {
      await api('/subscriptions/verify', 'POST', { purchaseToken: purchase.purchaseToken });
      reload();
    }
    if (purchase.productId === packId) {
      await api('/subscriptions/credits/verify', 'POST', { purchaseToken: purchase.purchaseToken });
      update(await api<User>('/auth/me'));
    }
  }

  useEffect(() => {
    let disposed = false;
    let module: typeof import('expo-iap') | undefined;
    let updated: { remove: () => void } | undefined;
    let errors: { remove: () => void } | undefined;
    setBusy(true);
    void (async () => {
      try {
        module = await import('expo-iap');
        if (disposed) return;
        updated = module.purchaseUpdatedListener(purchase => {
          void verify(purchase).catch(error => { if (!disposed) setFeedback(message(error)); });
        });
        errors = module.purchaseErrorListener(error => { if (!disposed) setFeedback(error.message); });
        await module.initConnection();
        if (disposed) { await module.endConnection(); return; }
        const subscriptions = id ? await module.fetchProducts({ skus: [id], type: 'subs' }) : [];
        const products = packId ? await module.fetchProducts({ skus: [packId], type: 'in-app' }) : [];
        if (!disposed) {
          setBilling(module);
          setProduct(subscriptions?.find(item => item.id === id && item.platform === 'android') as ProductSubscriptionAndroid | undefined);
          setPack(products?.find(item => item.id === packId && item.platform === 'android') as ProductAndroid | undefined);
        }
      } catch (error) { if (!disposed) setFeedback(message(error)); }
      finally { if (!disposed) setBusy(false); }
    })();
    return () => {
      disposed = true;
      updated?.remove();
      errors?.remove();
      void module?.endConnection().catch(() => undefined);
    };
  // The configured product identifies the connection and purchase listeners.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, packId]);

  async function run(action: () => Promise<unknown>) {
    setBusy(true); setFeedback('');
    try { await action(); } catch (error) { setFeedback(message(error)); } finally { setBusy(false); }
  }

  const offer = product?.subscriptionOfferDetailsAndroid?.find(item => !item.offerId);
  return <Panel>
    {!!id && <Type kind="title">Premium</Type>}
    {!!id && <Type kind="muted">{plan.premiumTurns} AI turns per day.</Type>}
    {offer?.pricingPhases.pricingPhaseList.map((phase, index) => <Type key={index}>{phase.formattedPrice} · {phase.billingPeriod.replace(/^P/, '')}</Type>)}
    {feedback && <Notice text={feedback} />}
    {!!id && !active && <Button title="Subscribe with Google Play" busy={busy} disabled={!billing || !offer} onPress={() => void run(() => billing!.requestPurchase({
      type: 'subs', request: { google: { skus: [id], obfuscatedAccountId: plan.accountId, subscriptionOffers: [{ sku: id, offerToken: offer!.offerToken }] } },
    }))} />}
    {!!pack && !!packId && <Button title={'Buy ' + plan.creditPack?.credits + ' image credits · ' + pack.displayPrice} busy={busy}
      disabled={!billing} onPress={() => void run(() => billing!.requestPurchase({
        type: 'in-app', request: { google: { skus: [packId], obfuscatedAccountId: plan.accountId } },
      }))} />}
    <Button title="Restore Google Play purchase" tone="secondary" busy={busy} disabled={!billing} onPress={() => void run(async () => {
      const purchases = await billing!.getAvailablePurchases();
      const matching = purchases.filter(item => (item.productId === id || item.productId === packId) && item.purchaseToken);
      if (!matching.length) throw new Error('No matching purchase was found.');
      for (const purchase of matching) await verify(purchase);
    })} />
    <Button title="Manage in Google Play" tone="ghost" onPress={() => void run(() => Linking.openURL('https://play.google.com/store/account/subscriptions?package=com.storyverse.android'))} />
  </Panel>;
}

