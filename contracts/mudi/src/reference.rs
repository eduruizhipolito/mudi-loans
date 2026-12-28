use soroban_sdk::{
    xdr::{FromXdr, ToXdr},
    Address, Bytes, Env, MuxedAddress,
};

/// `ScVal::Address`, the first 4 bytes of every serialized address.
const ADDRESS: u32 = 18;
/// `ScAddress` types: a plain address and the same one with a number (CAP-67
/// for accounts, CAP-84 for contracts).
const ACCOUNT: u8 = 0;
const MUXED_ACCOUNT: u32 = 2;
const MUXED_CONTRACT: u32 = 5;
const KEY_BYTES: u32 = 32;

/// The same address with a number attached. A transfer to it reaches the same
/// balance, and the asset publishes the number in its event.
///
/// The SDK only builds these from text, so this writes the serialized form:
/// type, number and the 32 bytes that identify the account or contract.
pub fn with_number(env: &Env, address: &Address, number: u64) -> MuxedAddress {
    let plain = address.to_xdr(env);
    // The last byte of the 4 that hold the `ScAddress` type.
    let muxed_type = if plain.get_unchecked(7) == ACCOUNT {
        MUXED_ACCOUNT
    } else {
        MUXED_CONTRACT
    };
    let mut muxed = Bytes::from_array(env, &ADDRESS.to_be_bytes());
    muxed.extend_from_array(&muxed_type.to_be_bytes());
    muxed.extend_from_array(&number.to_be_bytes());
    muxed.append(&plain.slice(plain.len() - KEY_BYTES..));
    MuxedAddress::from_xdr(env, &muxed).unwrap()
}
