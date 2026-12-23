'use client';

import { use, useEffect, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useCooperative } from '@/hooks/useCooperative';

/**
 * Cooperative workspace — Issue #1431
 *
 * Shows the cooperative's payout shares and bargaining position, with member
 * management, pooled projects, payout history and negotiation actions.
 */
export default function CooperativeDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const {
    cooperative,
    terms,
    isLoading,
    error,
    addMember,
    removeMember,
    updateMemberShares,
    recordPayout,
    poolProject,
    startRound,
    submitOffer,
    vote,
    finalizeRound,
  } = useCooperative(id);

  const [member, setMember] = useState({ userId: '', walletAddress: '' });
  const [shareWeights, setShareWeights] = useState<Record<string, string>>({});
  const [walletAddresses, setWalletAddresses] = useState<Record<string, string>>({});
  const [project, setProject] = useState({ projectId: '', quantityTons: '' });
  const [offer, setOffer] = useState({ buyerId: '', pricePerTon: '', quantityTons: '' });
  const [voterId, setVoterId] = useState('');
  const [floorPricePerTon, setFloorPricePerTon] = useState('');
  const [payout, setPayout] = useState({ amount: '', assetCode: 'USDC', transactionHash: '' });

  useEffect(() => {
    if (cooperative) {
      setShareWeights(
        Object.fromEntries(
          cooperative.members.map((item) => [item.userId, String(item.shareWeightPercent)])
        )
      );
      setWalletAddresses(
        Object.fromEntries(
          cooperative.members.map((item) => [item.userId, item.walletAddress ?? ''])
        )
      );
    }
  }, [cooperative]);

  async function handleAddMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!member.userId.trim() || !member.walletAddress.trim() || !cooperative) return;
    const updated = await addMember(
      { userId: member.userId.trim(), walletAddress: member.walletAddress.trim() },
      cooperative.founderId
    );
    if (updated) setMember({ userId: '', walletAddress: '' });
  }

  async function handleRemoveMember(userId: string) {
    if (cooperative) await removeMember(userId, cooperative.founderId);
  }

  async function handleSaveShares(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!cooperative) return;
    await updateMemberShares(
      cooperative.founderId,
      cooperative.members.map((item) => ({
        userId: item.userId,
        walletAddress: walletAddresses[item.userId],
        shareWeightPercent: Number(shareWeights[item.userId]),
      }))
    );
  }

  async function handleRecordPayout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!cooperative) return;
    const saved = await recordPayout({
      requesterId: cooperative.founderId,
      amount: Number(payout.amount),
      assetCode: payout.assetCode,
      transactionHash: payout.transactionHash,
    });
    if (saved) setPayout({ amount: '', assetCode: 'USDC', transactionHash: '' });
  }

  async function handlePool(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!project.projectId.trim()) return;
    await poolProject({
      projectId: project.projectId.trim(),
      contributorId: cooperative?.founderId ?? '',
      quantityTons: Number(project.quantityTons),
    });
    setProject({ projectId: '', quantityTons: '' });
  }

  async function handleOffer(event: FormEvent<HTMLFormElement>, roundId: string) {
    event.preventDefault();
    await submitOffer(roundId, {
      buyerId: offer.buyerId.trim(),
      pricePerTon: Number(offer.pricePerTon),
      quantityTons: Number(offer.quantityTons),
    });
    setOffer({ buyerId: '', pricePerTon: '', quantityTons: '' });
  }

  if (isLoading) return <p className="p-10 text-gray-500">Loading cooperative…</p>;
  if (!cooperative || !terms) {
    return <p className="p-10 text-red-600">{error ?? 'Cooperative not found'}</p>;
  }

  const selectedFloorPrice = Number(floorPricePerTon || terms.effectivePricePerTon);

  return (
    <main className="mx-auto max-w-5xl px-4 py-10">
      <header className="mb-8">
        <div className="flex items-center gap-3">
          <h1 className="text-3xl font-bold text-gray-900">{cooperative.name}</h1>
          <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs uppercase tracking-wide text-gray-600">
            {cooperative.status}
          </span>
        </div>
        <p className="mt-1 text-gray-600">
          {cooperative.region} · founder {cooperative.founderId}
        </p>
        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
      </header>

      <section className="mb-8 grid gap-4 rounded-lg border border-gray-200 p-6 sm:grid-cols-4">
        <div>
          <p className="text-sm text-gray-500">Pooled volume</p>
          <p className="text-2xl font-semibold text-gray-900">{terms.pooledQuantityTons} t</p>
        </div>
        <div>
          <p className="text-sm text-gray-500">Collective discount</p>
          <p className="text-2xl font-semibold text-gray-900">{terms.discountPercent}%</p>
        </div>
        <div>
          <p className="text-sm text-gray-500">Effective price</p>
          <p className="text-2xl font-semibold text-gray-900">${terms.effectivePricePerTon}/t</p>
        </div>
        <div>
          <p className="text-sm text-gray-500">Next tier</p>
          <p className="text-2xl font-semibold text-gray-900">
            {terms.missingTonsForNextTier === null ? 'Max' : `${terms.missingTonsForNextTier} t`}
          </p>
        </div>
        <p className="sm:col-span-4 text-sm text-gray-600">
          {terms.meetsMemberMinimum
            ? `Bargaining unlocked · estimated value $${terms.estimatedTotal.toLocaleString()} (saves $${terms.estimatedSavings.toLocaleString()})`
            : `Add ${terms.minMembersToBargain - terms.memberCount} more member(s) to unlock bargaining`}
        </p>
      </section>

      <div className="grid gap-8 lg:grid-cols-2">
        <section className="rounded-lg border border-gray-200 p-6">
          <h2 className="text-xl font-semibold text-gray-900">
            Members &amp; payout shares ({cooperative.members.length})
          </h2>
          <form className="mt-4 space-y-3" onSubmit={handleSaveShares}>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs uppercase text-gray-500">
                  <tr>
                    <th className="py-2 pr-3">Member / Stellar wallet</th>
                    <th className="py-2 pr-3">Share %</th>
                    <th className="py-2 pr-3">Earned by asset</th>
                    <th className="py-2">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {cooperative.members.map((item) => {
                    const earnedByAsset = new Map<string, number>();
                    for (const entry of cooperative.payouts) {
                      const allocation = entry.allocations.find(
                        (candidate) => candidate.userId === item.userId
                      );
                      if (allocation) {
                        earnedByAsset.set(
                          entry.assetCode,
                          (earnedByAsset.get(entry.assetCode) ?? 0) + allocation.amount
                        );
                      }
                    }
                    return (
                      <tr key={item.userId} className="border-t border-gray-100">
                        <td className="py-3 pr-3">
                          <p className="font-medium text-gray-900">
                            {item.name} <span className="text-gray-500">({item.role})</span>
                          </p>
                          <label className="sr-only" htmlFor={`wallet-${item.userId}`}>
                            {item.name} Stellar wallet address
                          </label>
                          <input
                            id={`wallet-${item.userId}`}
                            required
                            value={walletAddresses[item.userId] ?? ''}
                            onChange={(event: ChangeEvent<HTMLInputElement>) =>
                              setWalletAddresses({
                                ...walletAddresses,
                                [item.userId]: event.target.value,
                              })
                            }
                            placeholder="G... Stellar wallet"
                            className="mt-1 w-full min-w-48 rounded border border-gray-300 px-2 py-1 font-mono text-xs"
                          />
                          <p className="text-xs text-gray-500">{item.contributedTons} t pooled</p>
                        </td>
                        <td className="py-3 pr-3">
                          <label className="sr-only" htmlFor={`share-${item.userId}`}>
                            {item.name} payout share percentage
                          </label>
                          <input
                            id={`share-${item.userId}`}
                            type="number"
                            min="0.01"
                            max="100"
                            step="0.01"
                            required
                            value={shareWeights[item.userId] ?? ''}
                            onChange={(event: ChangeEvent<HTMLInputElement>) =>
                              setShareWeights({
                                ...shareWeights,
                                [item.userId]: event.target.value,
                              })
                            }
                            className="w-24 rounded border border-gray-300 px-2 py-1"
                          />
                        </td>
                        <td className="py-3 pr-3 font-medium text-gray-900">
                          {earnedByAsset.size > 0
                            ? [...earnedByAsset.entries()]
                                .map(([assetCode, amount]) => `${amount.toFixed(7)} ${assetCode}`)
                                .join(', ')
                            : '—'}
                        </td>
                        <td className="py-3">
                          {item.role !== 'founder' && (
                            <button
                              type="button"
                              onClick={() => void handleRemoveMember(item.userId)}
                              className="text-red-700 hover:underline"
                            >
                              Remove
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t border-gray-200 font-semibold">
                    <td className="py-2">Total share weight</td>
                    <td className="py-2">
                      {cooperative.members
                        .reduce((total, item) => total + Number(shareWeights[item.userId] || 0), 0)
                        .toFixed(2)}
                      %
                    </td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              </table>
            </div>
            <button type="submit" className="rounded border border-gray-300 px-3 py-2 text-sm">
              Save shares
            </button>
          </form>

          <form className="mt-5 grid gap-2 sm:grid-cols-2" onSubmit={handleAddMember}>
            <input
              required
              value={member.userId}
              onChange={(event: ChangeEvent<HTMLInputElement>) =>
                setMember({ ...member, userId: event.target.value })
              }
              placeholder="farmer ID to invite"
              className="flex-1 rounded border border-gray-300 px-3 py-2 text-sm"
            />
            <input
              required
              value={member.walletAddress}
              onChange={(event: ChangeEvent<HTMLInputElement>) =>
                setMember({ ...member, walletAddress: event.target.value })
              }
              placeholder="Stellar G... wallet"
              className="flex-1 rounded border border-gray-300 px-3 py-2 text-sm"
            />
            <button
              type="submit"
              className="rounded bg-green-700 px-3 py-2 text-sm text-white sm:col-span-2"
            >
              Add member
            </button>
          </form>
        </section>

        <section className="rounded-lg border border-gray-200 p-6">
          <h2 className="text-xl font-semibold text-gray-900">
            Pooled projects ({cooperative.pooledProjects.length})
          </h2>
          <ul className="mt-4 space-y-2">
            {cooperative.pooledProjects.map((item) => (
              <li key={item.id} className="flex justify-between text-sm">
                <span className="font-medium text-gray-900">{item.projectName}</span>
                <span className="text-gray-600">
                  {item.quantityTons} t @ ${item.pricePerTon}
                </span>
              </li>
            ))}
            {cooperative.pooledProjects.length === 0 && (
              <li className="text-sm text-gray-500">Nothing pooled yet.</li>
            )}
          </ul>

          <form className="mt-4 flex gap-2" onSubmit={handlePool}>
            <input
              value={project.projectId}
              onChange={(event: ChangeEvent<HTMLInputElement>) =>
                setProject({ ...project, projectId: event.target.value })
              }
              placeholder="project id (e.g. proj-001)"
              className="flex-1 rounded border border-gray-300 px-3 py-2 text-sm"
            />
            <input
              type="number"
              min="0.01"
              step="0.01"
              value={project.quantityTons}
              onChange={(event: ChangeEvent<HTMLInputElement>) =>
                setProject({ ...project, quantityTons: event.target.value })
              }
              placeholder="tonnes"
              className="w-24 rounded border border-gray-300 px-3 py-2 text-sm"
            />
            <button type="submit" className="rounded bg-green-700 px-3 py-2 text-sm text-white">
              Pool
            </button>
          </form>
        </section>
      </div>

      <section className="mt-8 rounded-lg border border-gray-200 p-6">
        <h2 className="text-xl font-semibold text-gray-900">Pool payout history</h2>
        <p className="mt-1 text-sm text-gray-600">
          Record a confirmed pool payout transaction. Its amount is allocated using the saved member
          weights, with rounding remainder assigned to the final member.
        </p>
        <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={handleRecordPayout}>
          <label className="flex flex-col gap-1 text-sm text-gray-700">
            Amount received
            <input
              type="number"
              min="0.0000001"
              step="0.0000001"
              required
              value={payout.amount}
              onChange={(event: ChangeEvent<HTMLInputElement>) =>
                setPayout({ ...payout, amount: event.target.value })
              }
              className="rounded border border-gray-300 px-3 py-2"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm text-gray-700">
            Asset code
            <input
              required
              maxLength={12}
              value={payout.assetCode}
              onChange={(event: ChangeEvent<HTMLInputElement>) =>
                setPayout({ ...payout, assetCode: event.target.value })
              }
              className="rounded border border-gray-300 px-3 py-2"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm text-gray-700 sm:col-span-2">
            Confirmed Stellar transaction hash
            <input
              required
              minLength={64}
              maxLength={64}
              pattern="[0-9a-fA-F]{64}"
              value={payout.transactionHash}
              onChange={(event: ChangeEvent<HTMLInputElement>) =>
                setPayout({ ...payout, transactionHash: event.target.value })
              }
              className="rounded border border-gray-300 px-3 py-2 font-mono"
            />
          </label>
          <button type="submit" className="rounded bg-green-700 px-3 py-2 text-sm text-white">
            Allocate confirmed payout
          </button>
        </form>

        <div className="mt-6 space-y-4">
          {cooperative.payouts.length === 0 && (
            <p className="text-sm text-gray-500">No pool payouts recorded yet.</p>
          )}
          {cooperative.payouts.map((entry) => (
            <article key={entry.id} className="rounded border border-gray-200 p-4">
              <div className="flex flex-wrap justify-between gap-2 text-sm">
                <span className="font-semibold text-gray-900">
                  {entry.amount} {entry.assetCode} · {new Date(entry.createdAt).toLocaleString()}
                </span>
                <a
                  href={`https://stellar.expert/explorer/public/tx/${entry.transactionHash}`}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono text-green-800 hover:underline"
                >
                  {entry.transactionHash.slice(0, 8)}…{entry.transactionHash.slice(-8)}
                </a>
              </div>
              <ul className="mt-3 space-y-1 text-sm">
                {entry.allocations.map((allocation) => (
                  <li key={allocation.userId} className="flex flex-wrap justify-between gap-2">
                    <span className="font-mono text-gray-600">{allocation.walletAddress}</span>
                    <span className="font-medium text-gray-900">
                      {allocation.amount} {entry.assetCode} ({allocation.shareWeightPercent}%)
                    </span>
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </section>

      <section className="mt-8 rounded-lg border border-gray-200 p-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-xl font-semibold text-gray-900">Collective bargaining</h2>
          <label className="flex flex-col gap-1 text-sm text-gray-700">
            Minimum buyer price ($ / t)
            <input
              type="number"
              min="0.0000001"
              step="0.01"
              required
              value={floorPricePerTon || String(terms.effectivePricePerTon)}
              onChange={(event: ChangeEvent<HTMLInputElement>) =>
                setFloorPricePerTon(event.target.value)
              }
              className="w-40 rounded border border-gray-300 px-3 py-2"
            />
          </label>
          <button
            type="button"
            disabled={
              !terms.meetsMemberMinimum ||
              terms.pooledQuantityTons <= 0 ||
              !Number.isFinite(selectedFloorPrice) ||
              selectedFloorPrice <= 0
            }
            onClick={() => void startRound({ floorPricePerTon: selectedFloorPrice })}
            className="rounded bg-green-700 px-3 py-2 text-sm text-white disabled:opacity-50"
          >
            Open round
          </button>
        </div>

        <div className="mt-4 space-y-4">
          {cooperative.bargainingRounds.length === 0 && (
            <p className="text-sm text-gray-500">No bargaining rounds yet.</p>
          )}

          {cooperative.bargainingRounds.map((round) => (
            <article key={round.id} className="rounded border border-gray-200 p-4">
              <div className="flex items-center justify-between text-sm">
                <span className="font-medium text-gray-900">
                  Round {round.id} · target {round.targetQuantityTons} t · floor $
                  {round.floorPricePerTon}/t
                </span>
                <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs uppercase text-gray-600">
                  {round.status}
                </span>
              </div>

              {round.offer ? (
                <p className="mt-2 text-sm text-gray-700">
                  Offer from {round.offer.buyerName}: ${round.offer.pricePerTon}/t for{' '}
                  {round.offer.quantityTons} t ({round.votes.length} vote
                  {round.votes.length === 1 ? '' : 's'})
                </p>
              ) : (
                <form
                  className="mt-3 flex flex-wrap gap-2"
                  onSubmit={(event: FormEvent<HTMLFormElement>) =>
                    void handleOffer(event, round.id)
                  }
                >
                  <input
                    value={offer.buyerId}
                    onChange={(event: ChangeEvent<HTMLInputElement>) =>
                      setOffer({ ...offer, buyerId: event.target.value })
                    }
                    placeholder="buyer ID"
                    className="rounded border border-gray-300 px-3 py-2 text-sm"
                  />
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={offer.pricePerTon}
                    onChange={(event: ChangeEvent<HTMLInputElement>) =>
                      setOffer({ ...offer, pricePerTon: event.target.value })
                    }
                    placeholder="$ / t"
                    className="w-24 rounded border border-gray-300 px-3 py-2 text-sm"
                  />
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={offer.quantityTons}
                    onChange={(event: ChangeEvent<HTMLInputElement>) =>
                      setOffer({ ...offer, quantityTons: event.target.value })
                    }
                    placeholder="tonnes"
                    className="w-24 rounded border border-gray-300 px-3 py-2 text-sm"
                  />
                  <button
                    type="submit"
                    className="rounded bg-green-700 px-3 py-2 text-sm text-white"
                  >
                    Record offer
                  </button>
                </form>
              )}

              {round.offer && round.status !== 'accepted' && round.status !== 'rejected' && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <input
                    value={voterId}
                    onChange={(event: ChangeEvent<HTMLInputElement>) =>
                      setVoterId(event.target.value)
                    }
                    placeholder="your farmer ID"
                    className="rounded border border-gray-300 px-3 py-2 text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => void vote(round.id, voterId.trim(), 'accept')}
                    className="rounded bg-green-700 px-3 py-2 text-sm text-white"
                  >
                    Accept
                  </button>
                  <button
                    type="button"
                    onClick={() => void vote(round.id, voterId.trim(), 'reject')}
                    className="rounded bg-red-600 px-3 py-2 text-sm text-white"
                  >
                    Reject
                  </button>
                  <button
                    type="button"
                    onClick={() => void finalizeRound(round.id)}
                    className="rounded border border-gray-300 px-3 py-2 text-sm"
                  >
                    Close with quorum
                  </button>
                </div>
              )}
            </article>
          ))}
        </div>
      </section>
    </main>
  );
}
