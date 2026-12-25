use std::any::Any;
use std::any::TypeId;
use std::collections::HashMap;
use std::hash::BuildHasherDefault;
use std::sync::Arc;
use std::sync::Mutex;

/// A state value, kept alive for as long as this is held.
pub(crate) struct State<T: Send + Sync + 'static>(Arc<T>);

impl<T: Send + Sync + 'static> std::ops::Deref for State<T> {
    type Target = T;

    #[inline(always)]
    fn deref(&self) -> &T {
        &self.0
    }
}

impl<T: Send + Sync + 'static> Clone for State<T> {
    fn clone(&self) -> Self {
        State(self.0.clone())
    }
}

impl<T: Send + Sync + 'static + PartialEq> PartialEq for State<T> {
    fn eq(&self, other: &Self) -> bool {
        self.0 == other.0
    }
}

impl<T: Send + Sync + std::fmt::Debug> std::fmt::Debug for State<T> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_tuple("State").field(&self.0).finish()
    }
}

// Taken from: https://github.com/SergioBenitez/state/blob/556c1b94db8ce8427a0e72de7983ab5a9af4cc41/src/ident_hash.rs
// This is a _super_ stupid hash. It just uses its input as the hash value. This
// hash is meant to be used _only_ for "prehashed" values. In particular, we use
// this so that hashing a TypeId is essentially a noop. This is because TypeIds
// are already unique integers.
#[derive(Default)]
struct IdentHash(u64);

impl std::hash::Hasher for IdentHash {
    fn finish(&self) -> u64 {
        self.0
    }

    fn write(&mut self, bytes: &[u8]) {
        for byte in bytes {
            self.write_u8(*byte);
        }
    }

    fn write_u8(&mut self, i: u8) {
        self.0 = (self.0 << 8) | (i as u64);
    }

    fn write_u64(&mut self, i: u64) {
        self.0 = i;
    }
}

type TypeIdMap = HashMap<TypeId, Arc<dyn Any + Sync + Send>, BuildHasherDefault<IdentHash>>;

/// The Tauri state manager.
#[derive(Debug)]
pub(crate) struct StateManager {
    map: Mutex<TypeIdMap>,
}

impl StateManager {
    pub(crate) fn new() -> Self {
        Self {
            map: Default::default(),
        }
    }

    pub(crate) fn set<T: Send + Sync + 'static>(&self, state: T) -> bool {
        let mut map = self.map.lock().unwrap();
        let type_id = TypeId::of::<T>();
        let already_set = map.contains_key(&type_id);
        if !already_set {
            map.insert(type_id, Arc::new(state));
        }
        !already_set
    }

    pub(crate) fn replace<T: Send + Sync + 'static>(&self, state: T) {
        let mut map = self.map.lock().unwrap();
        map.insert(TypeId::of::<T>(), Arc::new(state));
    }

    /// Gets the state associated with the specified type.
    pub(crate) fn get<T: Send + Sync + 'static>(&self) -> State<T> {
        self.try_get()
            .unwrap_or_else(|| panic!("state not found for type {}", std::any::type_name::<T>()))
    }

    /// Gets the state associated with the specified type.
    pub(crate) fn try_get<T: Send + Sync + 'static>(&self) -> Option<State<T>> {
        let map = self.map.lock().unwrap();
        let value = map.get(&TypeId::of::<T>())?.clone();
        value.downcast().ok().map(State)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_replaced_value_lives_until_its_last_user_is_done() {
        let manager = StateManager::new();
        let first = Arc::new(1);
        manager.replace(first.clone());

        let in_use = manager.get::<Arc<i32>>();
        manager.replace(Arc::new(2));
        assert_eq!(**in_use, 1);
        assert_eq!(**manager.get::<Arc<i32>>(), 2);
        assert_eq!(Arc::strong_count(&first), 2);

        drop(in_use);
        assert_eq!(Arc::strong_count(&first), 1);
    }
}
