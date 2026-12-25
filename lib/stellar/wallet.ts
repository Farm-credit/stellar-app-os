import type { NetworkType, WalletBalance } from '@/lib/types/wallet';
import { networkConfig } from '@/lib/config/network';

const USDC_ASSET_CODE = 'USDC';

export async function connectFreighter(_network?: NetworkType): Promise<string> {
  if (typeof window === 'undefined') {
    throw new Error('Freighter wallet can only be accessed in the browser');
  }

  try {
    const { isConnected, requestAccess } = await import('@stellar/freighter-api');
    const connection = await isConnected();
    if (connection.error || !connection.isConnected) {
      throw new Error('Freighter wallet extension not found. Please install it.');
    }
    const result = await requestAccess();
    if (result.error || !result.address) {
      throw new Error('Connection rejected by user');
    }
    return result.address;
  } catch (error) {
    if (error instanceof Error) {
      if (
        error.message.includes('rejected') ||
        error.message.includes('denied') ||
        error.message.includes('cancel')
      ) {
        throw new Error('Connection rejected by user');
      }
      if (error.message.includes('timeout')) {
        throw new Error('Connection timeout. Please try again.');
      }
      throw error;
    }
    throw new Error('Failed to connect to Freighter wallet');
  }
}

export function connectAlbedo(network: NetworkType): Promise<string> {
  if (typeof window === 'undefined') {
    throw new Error('Albedo wallet can only be accessed in the browser');
  }

  return new Promise((resolve, reject) => {
    const networkParam = network === 'mainnet' ? 'public' : 'testnet';
    const intentUrl = `https://albedo.link/intent/public-key?network=${networkParam}`;

    const popup = window.open(
      intentUrl,
      'albedo',
      'width=500,height=600,scrollbars=yes,resizable=yes'
    );

    if (!popup) {
      reject(new Error('Popup blocked. Please allow popups for this site.'));
      return;
    }

    const checkClosed = setInterval(() => {
      if (popup.closed) {
        clearInterval(checkClosed);
        reject(new Error('Connection rejected by user'));
      }
    }, 500);

    const messageHandler = (event: MessageEvent) => {
      if (event.origin !== 'https://albedo.link') {
        return;
      }

      clearInterval(checkClosed);
      window.removeEventListener('message', messageHandler);

      if (popup && !popup.closed) {
        popup.close();
      }

      if (event.data.pubkey) {
        resolve(event.data.pubkey);
      } else if (event.data.error) {
        reject(new Error(event.data.error || 'Connection rejected by user'));
      } else {
        reject(new Error('Failed to get public key from Albedo'));
      }
    };

    window.addEventListener('message', messageHandler);

    setTimeout(() => {
      clearInterval(checkClosed);
      window.removeEventListener('message', messageHandler);
      if (popup && !popup.closed) {
        popup.close();
      }
      reject(new Error('Connection timeout. Please try again.'));
    }, 60000);
  });
}

export function connectXBull(_network: NetworkType): Promise<string> {
  if (typeof window === 'undefined') {
    throw new Error('xBull wallet can only be accessed in the browser');
  }

  return new Promise((resolve, reject) => {
    const _networkPassphrase =
      _network === 'mainnet'
        ? 'Public Global Stellar Network ; September 2015'
        : 'Test SDF Network ; September 2015';

    // Check if xBull is installed
    if (!(window as any).xbull) {
      reject(new Error('xBull wallet extension not found. Please install it.'));
      return;
    }

    try {
      (window as any).xbull
        .publicKey()
        .then((publicKey: string) => {
          resolve(publicKey);
        })
        .catch((error: any) => {
          if (error?.message?.includes('rejected') || error?.message?.includes('cancel')) {
            reject(new Error('Connection rejected by user'));
          } else {
            reject(new Error(error?.message || 'Failed to get public key from xBull'));
          }
        });
    } catch {
      reject(new Error('Failed to connect to xBull wallet'));
    }
  });
}

export function connectRango(_network: NetworkType): Promise<string> {
  if (typeof window === 'undefined') {
    throw new Error('Rango wallet can only be accessed in the browser');
  }

  return new Promise((resolve, reject) => {
    const rango = (window as any).rango;

    if (rango) {
      if (typeof rango.getPublicKey === 'function') {
        rango
          .getPublicKey()
          .then((pubKey: string) => resolve(pubKey))
          .catch((error: any) => {
            if (error?.message?.includes('rejected') || error?.message?.includes('cancel')) {
              reject(new Error('Connection rejected by user'));
            } else {
              reject(new Error(error?.message || 'Failed to get public key from Rango'));
            }
          });
        return;
      } else if (typeof rango.connect === 'function') {
        rango
          .connect()
          .then((res: any) => resolve(res.publicKey || res.address || res))
          .catch((error: any) => {
            if (error?.message?.includes('rejected') || error?.message?.includes('cancel')) {
              reject(new Error('Connection rejected by user'));
            } else {
              reject(new Error(error?.message || 'Failed to get public key from Rango'));
            }
          });
        return;
      }
    }

    reject(new Error('Rango wallet extension not found. Please install it.'));
  });
}

export async function isRangoInstalled(): Promise<boolean> {
  if (typeof window === 'undefined') return false;

  return !!(window as any).rango;
}

export async function isXBullInstalled(): Promise<boolean> {
  if (typeof window === 'undefined') return false;

  return !!(window as any).xbull;
}

export async function isFreighterInstalled(): Promise<boolean> {
  if (typeof window === 'undefined') return false;

  try {
    const { isConnected } = await import('@stellar/freighter-api');
    const result = await isConnected();
    return !result.error && result.isConnected;
  } catch {
    return false;
  }
}

export async function getFreighterNetwork(): Promise<NetworkType | null> {
  if (typeof window === 'undefined') return null;

  try {
    const { getNetwork } = await import('@stellar/freighter-api');
    const result = await getNetwork();
    if (result.error) return null;
    const network = result.network;

    if (network === 'PUBLIC') return 'mainnet';
    if (network === 'TESTNET') return 'testnet';
    return null;
  } catch (error) {
    console.error('Error getting Freighter network:', error);
    return null;
  }
}

export async function fetchBalance(
  publicKey: string,
  _network?: NetworkType
): Promise<WalletBalance> {
  try {
    const horizonUrl = networkConfig.horizonUrl;
    const response = await fetch(`${horizonUrl}/accounts/${publicKey}`);

    if (!response.ok) {
      if (response.status === 404) {
        return { xlm: '0.0000000', usdc: '0.0000000', usdt: '0.0000000', eurc: '0.0000000' };
      }
      throw new Error('Failed to fetch account balance');
    }

    const account = (await response.json()) as {
      balances: Array<{
        asset_type: string;
        asset_code?: string;
        asset_issuer?: string;
        balance: string;
      }>;
    };

    let xlmBalance = '0.0000000';
    let usdcBalance = '0.0000000';
    let usdtBalance = '0.0000000';
    let eurcBalance = '0.0000000';
    const usdcIssuer = networkConfig.usdcIssuer;
    const usdtIssuer = networkConfig.usdtIssuer;
    const eurcIssuer = networkConfig.eurcIssuer;

    for (const balance of account.balances) {
      if (balance.asset_type === 'native') {
        xlmBalance = balance.balance;
      } else if (balance.asset_code === USDC_ASSET_CODE && balance.asset_issuer === usdcIssuer) {
        usdcBalance = balance.balance;
      } else if (balance.asset_code === 'USDT' && balance.asset_issuer === usdtIssuer) {
        usdtBalance = balance.balance;
      } else if (balance.asset_code === 'EURC' && balance.asset_issuer === eurcIssuer) {
        eurcBalance = balance.balance;
      }
    }

    return { xlm: xlmBalance, usdc: usdcBalance, usdt: usdtBalance, eurc: eurcBalance };
  } catch (error) {
    console.error('Error fetching balance:', error);
    return { xlm: '0.0000000', usdc: '0.0000000', usdt: '0.0000000', eurc: '0.0000000' };
  }
}

export function formatBalance(balance: string): string {
  const num = parseFloat(balance);
  if (isNaN(num)) return '0.00';
  return num.toFixed(7).replace(/\.?0+$/, '');
}

export type WalletProvider = 'freighter' | 'albedo' | 'xbull' | 'rango';

export interface SignTransactionOptions {
  /** Wallet that should sign the transaction. Defaults to Freighter. */
  wallet?: WalletProvider;
  /** Network the transaction is built for. Defaults to the configured network. */
  network?: NetworkType;
  /** Optional address hint (required by some wallets such as Albedo). */
  address?: string;
}

function getNetworkPassphrase(network: NetworkType): string {
  return network === 'mainnet'
    ? 'Public Global Stellar Network ; September 2015'
    : 'Test SDF Network ; September 2015';
}

function normalizeSigningError(error: unknown, fallback: string): Error {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : (error as { message?: string } | null)?.message || '';

  if (
    message.toLowerCase().includes('rejected') ||
    message.toLowerCase().includes('denied') ||
    message.toLowerCase().includes('cancel')
  ) {
    return new Error('Transaction signing rejected by user');
  }
  if (message.toLowerCase().includes('timeout')) {
    return new Error('Signing timeout. Please try again.');
  }
  return new Error(message || fallback);
}

async function signWithFreighter(xdr: string, network: NetworkType): Promise<string> {
  const { signTransaction } = await import('@stellar/freighter-api');
  const result = await signTransaction(xdr, {
    networkPassphrase: getNetworkPassphrase(network),
  });
  if (result.error) {
    throw normalizeSigningError(result.error, 'Failed to sign transaction with Freighter');
  }
  if (!result.signedTxXdr) {
    throw new Error('Freighter did not return a signed transaction');
  }
  return result.signedTxXdr;
}

function signWithAlbedo(
  xdr: string,
  network: NetworkType,
  address?: string
): Promise<string> {
  if (typeof window === 'undefined') {
    throw new Error('Albedo wallet can only be accessed in the browser');
  }

  return new Promise((resolve, reject) => {
    const networkParam = network === 'mainnet' ? 'public' : 'testnet';
    const intentUrl = `https://albedo.link/intent/sign-xdr?xdr=${encodeURIComponent(
      xdr
    )}&network=${networkParam}${address ? `&pubkey=${encodeURIComponent(address)}` : ''}`;

    const popup = window.open(
      intentUrl,
      'albedo',
      'width=500,height=600,scrollbars=yes,resizable=yes'
    );

    if (!popup) {
      reject(new Error('Popup blocked. Please allow popups for this site.'));
      return;
    }

    const checkClosed = setInterval(() => {
      if (popup.closed) {
        clearInterval(checkClosed);
        reject(new Error('Transaction signing rejected by user'));
      }
    }, 500);

    const messageHandler = (event: MessageEvent) => {
      if (event.origin !== 'https://albedo.link') {
        return;
      }

      clearInterval(checkClosed);
      window.removeEventListener('message', messageHandler);

      if (popup && !popup.closed) {
        popup.close();
      }

      if (event.data?.signed_envelope_xdr) {
        resolve(event.data.signed_envelope_xdr);
      } else if (event.data?.signedXdr) {
        resolve(event.data.signedXdr);
      } else if (event.data?.error) {
        reject(normalizeSigningError(event.data.error, 'Failed to sign transaction with Albedo'));
      } else {
        reject(new Error('Failed to sign transaction with Albedo'));
      }
    };

    window.addEventListener('message', messageHandler);

    setTimeout(() => {
      clearInterval(checkClosed);
      window.removeEventListener('message', messageHandler);
      if (popup && !popup.closed) {
        popup.close();
      }
      reject(new Error('Signing timeout. Please try again.'));
    }, 60000);
  });
}

async function signWithXBull(xdr: string, network: NetworkType): Promise<string> {
  if (typeof window === 'undefined') {
    throw new Error('xBull wallet can only be accessed in the browser');
  }

  const xbull = (window as any).xbull;
  if (!xbull) {
    throw new Error('xBull wallet extension not found. Please install it.');
  }

  try {
    const signer = xbull.signTransaction ?? xbull.sign;
    if (typeof signer !== 'function') {
      throw new Error('xBull wallet does not support transaction signing');
    }
    const result = await signer.call(xbull, xdr, {
      network: network === 'mainnet' ? 'PUBLIC' : 'TESTNET',
      networkPassphrase: getNetworkPassphrase(network),
    });
    const signed = typeof result === 'string' ? result : result?.signedXdr ?? result?.xdr;
    if (!signed) {
      throw new Error('xBull did not return a signed transaction');
    }
    return signed;
  } catch (error) {
    throw normalizeSigningError(error, 'Failed to sign transaction with xBull');
  }
}

async function signWithRango(xdr: string, network: NetworkType): Promise<string> {
  if (typeof window === 'undefined') {
    throw new Error('Rango wallet can only be accessed in the browser');
  }

  const rango = (window as any).rango;
  if (!rango) {
    throw new Error('Rango wallet extension not found. Please install it.');
  }

  try {
    const signer = rango.signTransaction ?? rango.sign;
    if (typeof signer !== 'function') {
      throw new Error('Rango wallet does not support transaction signing');
    }
    const result = await signer.call(rango, xdr, {
      network: network === 'mainnet' ? 'PUBLIC' : 'TESTNET',
      networkPassphrase: getNetworkPassphrase(network),
    });
    const signed = typeof result === 'string' ? result : result?.signedXdr ?? result?.xdr;
    if (!signed) {
      throw new Error('Rango did not return a signed transaction');
    }
    return signed;
  } catch (error) {
    throw normalizeSigningError(error, 'Failed to sign transaction with Rango');
  }
}

/**
 * Signs an arbitrary Stellar/Soroban transaction XDR with the connected wallet
 * and returns the signed XDR, ready to be submitted to the network.
 */
export async function signTransaction(
  xdr: string,
  options: SignTransactionOptions = {}
): Promise<string> {
  if (!xdr) {
    throw new Error('Transaction XDR is required for signing');
  }

  const network = options.network ?? networkConfig.network;
  const wallet = options.wallet ?? 'freighter';

  switch (wallet) {
    case 'freighter':
      return signWithFreighter(xdr, network);
    case 'albedo':
      return signWithAlbedo(xdr, network, options.address);
    case 'xbull':
      return signWithXBull(xdr, network);
    case 'rango':
      return signWithRango(xdr, network);
    default:
      throw new Error(`Unsupported wallet provider: ${String(wallet)}`);
  }
}
